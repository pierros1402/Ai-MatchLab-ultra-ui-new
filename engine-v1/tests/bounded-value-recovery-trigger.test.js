import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyIntradayRecovery} from '../core/bounded-value-recovery-admission.js';
const repository='owner/repo',today='2026-12-06';
function fixture(){
  const run={id:123,run_attempt:2,head_repository:{full_name:repository},head_branch:'main',path:'.github/workflows/intraday-deploy-snapshot-refresh.yml',event:'schedule',status:'completed',conclusion:'failure',head_sha:'a'.repeat(40),run_started_at:'2026-12-06T09:00:00Z'};
  const names=['Resolve day key','Bind admitted writer to successful read-only regression','Commit independent LIVE/FT snapshot checkpoint','Repair derived details after verified history preparation'];
  const jobs=[{name:'refresh-and-commit-snapshot',run_id:123,run_attempt:2,conclusion:'failure',steps:names.map((name,i)=>({name,conclusion:i===3?'skipped':'success',completed_at:'2026-12-06T09:01:00Z'}))}];
  return {run,jobs,repository,today};
}
test('interrupted scheduled recovery is eligible with exact writer attempt',()=>{
  const x=fixture();
  assert.deepEqual(classifyIntradayRecovery(x),{eligible:true,reason:'INTRADAY_RECOVERY_INTERRUPTED',dayKey:today,runId:123,runAttempt:2,sourceSha:'a'.repeat(40)});
  x.jobs[0].steps[3].conclusion='failure';
  assert.equal(classifyIntradayRecovery(x).eligible,true);
});
const cases=[
 ['wrong repository',x=>x.run.head_repository.full_name='other/repo','UNTRUSTED_OR_NONFAILED_RUN'],
 ['wrong branch',x=>x.run.head_branch='dev','UNTRUSTED_OR_NONFAILED_RUN'],
 ['wrong workflow',x=>x.run.path='other.yml','UNTRUSTED_OR_NONFAILED_RUN'],
 ['successful upstream',x=>x.run.conclusion='success','UNTRUSTED_OR_NONFAILED_RUN'],
 ['manual date unbound',x=>x.run.event='workflow_dispatch','MANUAL_DAY_NOT_BOUND'],
 ['expired run',x=>x.run.run_started_at='2026-12-05T09:00:00Z','RUN_DAY_EXPIRED'],
 ['bad source',x=>x.run.head_sha='bad','INVALID_RUN_BINDING'],
 ['duplicate writer',x=>x.jobs.push(structuredClone(x.jobs[0])),'WRITER_NOT_UNIQUE'],
 ['old attempt',x=>x.jobs[0].run_attempt=1,'WRITER_ATTEMPT_MISMATCH'],
 ['wrong run',x=>x.jobs[0].run_id=124,'WRITER_ATTEMPT_MISMATCH'],
 ['missing truth gate',x=>x.jobs[0].steps.splice(2,1),'TRUTH_CHECKPOINT_NOT_ESTABLISHED'],
 ['failed truth gate',x=>x.jobs[0].steps[2].conclusion='failure','TRUTH_CHECKPOINT_NOT_ESTABLISHED'],
 ['duplicate gate',x=>x.jobs[0].steps.push(structuredClone(x.jobs[0].steps[0])),'TRUTH_CHECKPOINT_NOT_ESTABLISHED'],
 ['day resolution expired',x=>x.jobs[0].steps[0].completed_at='2026-12-05T20:00:00Z','RESOLVED_DAY_EXPIRED'],
 ['missing day timestamp',x=>delete x.jobs[0].steps[0].completed_at,'DAY_RESOLUTION_TIME_MISSING'],
 ['already recovered',x=>x.jobs[0].steps[3].conclusion='success','RECOVERY_NOT_REQUIRED_OR_UNKNOWN'],
 ['unknown repair outcome',x=>x.jobs[0].steps[3].conclusion='cancelled','RECOVERY_NOT_REQUIRED_OR_UNKNOWN'],
 ['invalid day',x=>x.today='2026-02-30','INVALID_CURRENT_DAY']
];
for(const [name,mutate,reason] of cases)test(name,()=>{const x=fixture();mutate(x);assert.deepEqual(classifyIntradayRecovery(x),{eligible:false,reason});});
