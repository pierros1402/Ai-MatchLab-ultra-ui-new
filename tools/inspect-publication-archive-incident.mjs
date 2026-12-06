// Read-only incident inspection, pinned to the original archive commit.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const repo='pierros1402/Ai-MatchLab-ultra-ui-new',ref='5264c3a3b4c1250a2198039206b787018bb2777e';
const day='2026-12-05',runId='47494521196',attempt='1',stage='unified-production-record-captured-1796458799146-1',sourceCommit='8947761d1244707c67fa06b8b96c0202e0a93ad3';
const manifestPath=`checkpoints/${day}/${runId}/${attempt}/${stage}/manifest.json`;
const sha=b=>createHash('sha256').update(b).digest('hex');
const gitBlob=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const get=p=>execFileSync('gh',['api','--method','GET','-H','Accept: application/vnd.github.raw+json',`repos/${repo}/contents/${p}?ref=${ref}`],{maxBuffer:128*1024*1024,timeout:180000});
const out=process.argv[2];if(!out)throw Error('output directory required');
// Read-only Actions metadata: locate Daily runs around the incident, including failed/cancelled attempts.
const dailyRuns=JSON.parse(execFileSync('gh',['api','--method','GET',`repos/${repo}/actions/workflows/daily-deploy-snapshot.yml/runs`,'-f','created=2026-12-04T22:00:00Z..2026-12-05T21:59:59Z','-f','per_page=100'],{maxBuffer:16*1024*1024,timeout:60000}));
if(!Array.isArray(dailyRuns.workflow_runs)||dailyRuns.total_count>100)throw Error('daily_run_inventory_incomplete');
const dailyEvidence=[];
const incidentAt=Date.UTC(2026,11,5,8,27,36);

for(const run of dailyRuns.workflow_runs){
 const response=JSON.parse(execFileSync('gh',['api','--method','GET',`repos/${repo}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`,'-f','per_page=100'],{maxBuffer:16*1024*1024,timeout:60000}));
 if(!Array.isArray(response.jobs)||response.total_count>100)throw Error('daily_job_inventory_incomplete');
 dailyEvidence.push({id:run.id,head:run.head_sha,incidentRelation:Date.parse(run.created_at)<=incidentAt?'created_before_checkpoint':'created_after_checkpoint',status:run.status,conclusion:run.conclusion,createdAt:run.created_at,attempt:run.run_attempt,jobs:response.jobs.map(j=>({id:j.id,name:j.name,status:j.status,conclusion:j.conclusion,steps:(j.steps??[]).map(t=>({name:t.name,number:t.number,conclusion:t.conclusion,status:t.status}))}))});
}
fs.writeFileSync(path.join(out,'daily-run-evidence.json'),JSON.stringify(dailyEvidence,null,2)+'\n');
console.log(JSON.stringify({dailyRuns:dailyEvidence.map(r=>({...r,jobs:r.jobs.map(j=>({...j,steps:j.steps.filter(t=>t.conclusion==='failure'||t.conclusion==='cancelled'||/refresh value artifacts|run daily cycle/i.test(t.name))}))}))}));
// Pin the original Daily failure and preserve its exact bounded log evidence.
const failedDaily=dailyEvidence.find(r=>r.id===47437701767&&r.attempt===1&&r.head==='c908b45c1dd596d29ad905f4c0147d2f3cbc4d90');
if(!failedDaily||failedDaily.conclusion!=='failure')throw Error('original_daily_failure_missing');
const failedJob=failedDaily.jobs.find(j=>j.id===145410878962);
if(!failedJob||!failedJob.steps.some(t=>t.number===5&&t.name==='Resolve day key'&&t.conclusion==='failure'))throw Error('original_daily_step_mismatch');
const dailyLog=execFileSync('gh',['api','--allow-escape-sequences','--method','GET',`repos/${repo}/actions/jobs/145410878962/logs`],{maxBuffer:32*1024*1024,timeout:60000});
const lines=dailyLog.toString('utf8').replace(/[\x00-\x09\x0b-\x0c\x0e-\x1f\x7f-\x9f]/g,'').split(/\r?\n/).filter(l=>l.includes('##[error]Scheduled Daily missed admission window')||l.includes('##[error]Process completed with exit code 1.'));
if(!lines.some(l=>l.includes('Athens time: 00:36')))throw Error('original_daily_admission_reason_missing');
const failureEvidence={runId:failedDaily.id,attempt:1,sourceCommit:failedDaily.head,jobId:failedJob.id,step:5,logSha256:sha(dailyLog),lines,publicationAuthorized:false};
fs.writeFileSync(path.join(out,'original-daily-failure.json'),JSON.stringify(failureEvidence,null,2)+'\n');
console.log(JSON.stringify({originalDailyFailure:failureEvidence}));
const raw=get(manifestPath);
if(gitBlob(raw)!=='28940f18df6348668541a09f01436b268ea6c547')throw Error('incident_manifest_blob_mismatch');
const m=JSON.parse(raw);
const {schema,dayKey,files,missingBaselineFiles}=m;
if(schema!=='ai-matchlab.history-checkpoint.v1'||dayKey!==day||m.stage!==stage||m.runId!==runId||m.attempt!==attempt||m.sourceCommit!==sourceCommit||m.publicationApproved!==false||m.purpose!=='recovery_evidence_only'||!Array.isArray(files)||files.length!==161581||!Array.isArray(missingBaselineFiles))throw Error('incident_manifest_context_mismatch');
if(sha(JSON.stringify({schema,dayKey,stage,runId,attempt,sourceCommit,files,missingBaselineFiles}))!==m.fingerprint)throw Error('incident_manifest_fingerprint_mismatch');
const byPath=new Map();for(const f of files){if(byPath.has(f.path))throw Error('duplicate_manifest_path');byPath.set(f.path,f);}
const expected=[...['a','a2','b','b2'].map(id=>`data/value-plans/${day}/plan-${id}.json`),`data/value-comparison/${day}.json`,`data/value-unified/${day}/public-plan.json`];
const records=files.filter(f=>new RegExp('^data/value-unified/'+day+'/observations/[a-f0-9]{64}\\.json$').test(f.path)).map(f=>f.path);
if(records.length>20)throw Error('incident_record_scope_exceeded');
const diagnosticPaths=[`data/deploy-snapshots/${day}/manifest.json`,`data/deploy-snapshots/${day}/fixtures.json`,`data/deploy-snapshots/${day}/value.json`,`data/value/${day}.json`,`data/value-data-readiness/${day}.json`,`data/coverage-readiness/${day}.json`];
const selected=[...new Set([...expected,...records,...diagnosticPaths])],results=[];
for(const p of selected){
 const f=byPath.get(p);
 if(!f){results.push({path:p,status:'ABSENT_FROM_MANIFEST',missingBaseline:missingBaselineFiles.includes(p)});continue;}
 if(!Number.isSafeInteger(f.bytes)||f.bytes<0||f.bytes>20*1024*1024||!Array.isArray(f.chunks)||!f.chunks.length)throw Error('incident_payload_scope_invalid:'+p);
 const chunks=f.chunks.map(c=>{
  if(!/^[a-f0-9]{64}$/.test(c.sha256)||!/^[a-f0-9]{40}$/.test(c.oid))throw Error('invalid_chunk_binding');
  const bytes=get(`blobs/${c.sha256.slice(0,2)}/${c.sha256}`);
  if(bytes.length!==c.bytes||sha(bytes)!==c.sha256||gitBlob(bytes)!==c.oid)throw Error('incident_chunk_mismatch:'+p);
  return bytes;
 });
 const bytes=Buffer.concat(chunks);if(bytes.length!==f.bytes||sha(bytes)!==f.sha256)throw Error('incident_file_mismatch:'+p);
 let body;try{body=JSON.parse(bytes)}catch{body=null;}
 if(diagnosticPaths.includes(p)){
  if(!body||typeof body!=='object')throw Error('invalid_diagnostic_json:'+p);
  const summary={path:p,keys:Object.keys(body),date:body.date??body.dayKey??null,ok:body.ok??null,reason:body.reason??null,counts:body.counts??null,fixtureCount:Array.isArray(body.fixtures)?body.fixtures.length:null,pickCount:Array.isArray(body.picks)?body.picks.length:null,publicationUniverse:body.publicationUniverse??null,valueGate:body.valueGate??null,source:body.source??null,status:body.status??null,complete:body.complete??null,allLeagueDataCertified:body.allLeagueDataCertified??null,summary:body.summary??null};
  console.log(JSON.stringify({diagnostic:summary}));
 }
 results.push({path:p,status:'VERIFIED_BYTES',sha256:f.sha256,bytes:f.bytes,jsonValid:body!==null,date:body?.date??null,count:body?.count??null,ok:body?.ok??null,analysisComplete:body?.analysisComplete??null});
}
// Discover the actual archived day-input surface without downloading unrelated history.
const dayPaths=files.filter(f=>f.path.split('/').some(part=>part===day||part===day+'.json'));
 // A day filename elsewhere is not evidence that the required producer output exists.
 const misplacedValue=dayPaths.filter(f=>f.path.startsWith('data/value/')).map(f=>({path:f.path,bytes:f.bytes,sha256:f.sha256}));
 console.log(JSON.stringify({standaloneValueFamilyEntries:misplacedValue}));

const families={};
for(const f of dayPaths){
 const parts=f.path.split('/'),family=parts.slice(0,2).join('/');
 const entry=families[family]??={count:0,bytes:0};
 if(!Number.isSafeInteger(f.bytes)||f.bytes<0)throw Error('invalid_day_input_size');
 entry.count++;entry.bytes+=f.bytes;
}
const dayInventory={count:dayPaths.length,families,paths:dayPaths.map(f=>({path:f.path,bytes:f.bytes,sha256:f.sha256})),scope:'manifest_metadata_only'};
fs.writeFileSync(path.join(out,'day-input-inventory.json'),JSON.stringify(dayInventory,null,2)+'\n');
console.log(JSON.stringify({dayInputCount:dayInventory.count,families}));
const report={schema:'ai-matchlab.publication-incident-evidence.v1',ref,manifestPath,sourceCommit,manifestFingerprint:m.fingerprint,manifestFileCount:files.length,results,scope:'selected_payloads_only',fullArchiveVerified:false,publicationAuthorized:false,resumeAuthorized:false};
fs.writeFileSync(path.join(out,'incident.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report));
