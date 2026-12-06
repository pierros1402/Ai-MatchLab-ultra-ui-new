import fs from 'node:fs';
import path from 'node:path';
import {classifyRecoveryReplay} from '../engine-v1/core/bounded-value-recovery-admission.js';
import {athensDayKey} from '../engine-v1/core/daykey.js';

const action=process.argv[2];
if(!['check','record'].includes(action))throw Error('INVALID_ATTEMPT_ACTION');
const admission=JSON.parse(fs.readFileSync(process.env.RUNNER_TEMP+'/bounded-recovery-trigger.json','utf8'));
if(admission.dayKey!==process.env.DAY_KEY||admission.dayKey!==athensDayKey())throw Error('RECOVERY_DAY_ROLLOVER');
const file=path.join('data','bounded-value-recovery-attempts',admission.dayKey+'.json');
const previous=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):null;
const decision=classifyRecoveryReplay(previous,admission);
console.log(JSON.stringify(decision));
if(action==='check'){
  fs.appendFileSync(process.env.GITHUB_OUTPUT,'apply='+decision.apply+'\nrepublish='+(!decision.apply)+'\n');
}else{
  if(!decision.apply)throw Error('RECOVERY_ALREADY_COMMITTED');
  const result=JSON.parse(fs.readFileSync(path.join('data','deploy-snapshots',admission.dayKey,'value-data-recovery.json'),'utf8'));
  if(result.schema!=='ai-matchlab.value-data-recovery.v1'||result.dayKey!==admission.dayKey||result.apply!==true||
     result.frozenValuesPreserved!==true||result.historicalPredictionsRegenerated!==false||result.latestPromoted!==false||
     !['VERIFIED','UPSTREAM_DATA_UNAVAILABLE','ARTIFACTS_VERIFIED_HISTORICAL_EVIDENCE_UNAVAILABLE'].includes(result.status))throw Error('RECOVERY_RESULT_NOT_ADMISSIBLE');
  const next={schema:'ai-matchlab.bounded-recovery-attempt.v1',dayKey:admission.dayKey,attempts:[...(previous?.attempts||[]),{runId:admission.runId,runAttempt:admission.runAttempt,sourceSha:admission.sourceSha,state:'REPAIR_COMMITTED'}]};
  if(classifyRecoveryReplay(next,admission).apply!==false)throw Error('RECOVERY_LEDGER_READBACK_FAILED');
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,JSON.stringify(next,null,2)+'\n');
}
