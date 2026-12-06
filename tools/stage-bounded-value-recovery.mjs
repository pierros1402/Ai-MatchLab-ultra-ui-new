import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {classifyRecoveryWrite} from '../engine-v1/core/bounded-value-recovery-write-boundary.js';
import {classifyRecoveryReplay} from '../engine-v1/core/bounded-value-recovery-admission.js';

const day=process.env.DAY_KEY;
const plan=JSON.parse(fs.readFileSync(process.env.RUNNER_TEMP+'/bounded-recovery-admitted-plan.json','utf8'));
if(plan.schema!=='ai-matchlab.value-data-recovery.v1'||plan.dayKey!==day||plan.apply!==false||plan.status!=='DRY_RUN'||!['HEALTHY','REPAIRABLE'].includes(plan.plan?.status))throw Error('INVALID_ADMITTED_RECOVERY_PLAN');
const validateIds=ids=>{
  if(!Array.isArray(ids)||ids.some(id=>typeof id!=='string'||!/^cid_[A-Za-z0-9_]+$/.test(id))||new Set(ids).size!==ids.length)throw Error('INVALID_RECOVERY_TARGET_IDS');
  return ids;
};
const detailIds=validateIds(plan.plan.fixtureIds),assessmentIds=validateIds(plan.assessmentCandidates);
if(plan.plan.status==='HEALTHY'&&detailIds.length)throw Error('HEALTHY_PLAN_WITH_REPAIR_TARGETS');
const git=args=>execFileSync('git',args,{encoding:'utf8',maxBuffer:32*1024*1024});
const entries=raw=>raw.split('\0').filter(Boolean);
if(git(['diff','--cached','--name-only','-z']))throw Error('PREEXISTING_STAGED_CHANGES');
const tracked=entries(git(['diff','--no-renames','--name-status','-z','HEAD']));
if(tracked.length%2)throw Error('INVALID_TRACKED_CHANGE_INVENTORY');
const rows=[];
for(let i=0;i<tracked.length;i+=2)rows.push({status:tracked[i],path:tracked[i+1],ignored:false});
for(const p of entries(git(['ls-files','--others','--exclude-standard','-z'])))rows.push({status:'A',path:p,ignored:false});
for(const p of entries(git(['ls-files','--others','--ignored','--exclude-standard','-z','--','data'])))rows.push({status:'A',path:p,ignored:true});
// The ledger is a narrow exception, not a general path allowlist.
// Its previous bytes come from HEAD, not the mutable worktree.
const ledgerPath='data/bounded-value-recovery-attempts/'+day+'.json';
const ledgerRows=rows.filter(r=>r.path===ledgerPath);
const automatic=process.env.GITHUB_EVENT_NAME==='workflow_run';
if(automatic&&ledgerRows.length!==1)throw Error('RECOVERY_LEDGER_WRITE_REQUIRED');
let ledgerAuthorized=false;
if(automatic){
  const admission=JSON.parse(fs.readFileSync(process.env.RUNNER_TEMP+'/bounded-recovery-trigger.json','utf8'));
  if(admission.dayKey!==day)throw Error('RECOVERY_LEDGER_DAY_MISMATCH');
  const row=ledgerRows[0];
  if(row.ignored||!['A','M'].includes(row.status)||!fs.lstatSync(ledgerPath).isFile())throw Error('RECOVERY_LEDGER_PATH_INVALID');
  const previous=row.status==='A'?null:JSON.parse(git(['show','HEAD:'+ledgerPath]));
  if(!classifyRecoveryReplay(previous,admission).apply)throw Error('RECOVERY_LEDGER_REPLAY');
  const expected={schema:'ai-matchlab.bounded-recovery-attempt.v1',dayKey:day,attempts:[...(previous?.attempts||[]),{runId:admission.runId,runAttempt:admission.runAttempt,sourceSha:admission.sourceSha,state:'REPAIR_COMMITTED'}]};
  const actual=JSON.parse(fs.readFileSync(ledgerPath,'utf8'));
  if(JSON.stringify(actual)!==JSON.stringify(expected))throw Error('RECOVERY_LEDGER_APPEND_MISMATCH');
  ledgerAuthorized=true;
}
const seen=new Set();
for(const row of rows){
  if(seen.has(row.path))throw Error('DUPLICATE_RECOVERY_PATH '+row.path);
  seen.add(row.path);
  row.decision=row.path===ledgerPath&&ledgerAuthorized?'PUBLISH':classifyRecoveryWrite({day,...row,detailIds,assessmentIds});
  if(row.status!=='D'&&!fs.lstatSync(row.path).isFile())row.decision='DENY';
  if(row.ignored&&row.decision==='PUBLISH')row.decision='DENY';
}
const denied=rows.filter(r=>r.decision==='DENY');
const publish=rows.filter(r=>r.decision==='PUBLISH').map(r=>r.path).sort();
const custody=rows.filter(r=>r.decision==='CUSTODY').map(r=>r.path).sort();
const receipt={day,detailIds,assessmentIds,rows,publish,custody,denied,publicationAuthorized:false};
fs.writeFileSync(process.env.RUNNER_TEMP+'/bounded-recovery-write-set.json',JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify({day,publishCount:publish.length,custodyCount:custody.length,denied}));
if(denied.length)throw Error('RECOVERY_WRITE_BOUNDARY_DENIED');
for(const p of publish)git(['--literal-pathspecs','add','--',p]);
const staged=entries(git(['diff','--cached','--no-renames','--name-only','-z'])).sort();
if(JSON.stringify(staged)!==JSON.stringify(publish))throw Error('RECOVERY_STAGED_SET_MISMATCH');
