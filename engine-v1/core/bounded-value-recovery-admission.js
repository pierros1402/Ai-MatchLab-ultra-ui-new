// Automatic recovery is restricted to a failed, admitted main-branch
// Intraday writer for the current Athens day. A failed workflow alone is
// insufficient authority: the exact recovery stage must not have succeeded.
export function classifyIntradayRecovery({run, jobs, repository, today} = {}) {
  const deny = reason => ({eligible:false,reason});
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today||'') ||
      !Number.isFinite(Date.parse(today)) || new Date(today).toISOString().slice(0,10)!==today) return deny('INVALID_CURRENT_DAY');
  if (typeof repository!=='string'||!repository.includes('/')) return deny('INVALID_REPOSITORY');
  if (!run || run.head_repository?.full_name!==repository || run.head_branch!=='main' ||
      run.path!=='.github/workflows/intraday-deploy-snapshot-refresh.yml' ||
      !['schedule','workflow_dispatch'].includes(run.event) ||
      run.status!=='completed' || run.conclusion!=='failure') return deny('UNTRUSTED_OR_NONFAILED_RUN');
  if (!Number.isSafeInteger(run.id)||run.id<=0||!Number.isSafeInteger(run.run_attempt)||run.run_attempt<=0||
      !/^[a-f0-9]{40}$/.test(run.head_sha||'')) return deny('INVALID_RUN_BINDING');
  // Manual runs may target historical days. Without a trusted exact day
  // receipt, never infer their target from wall-clock time.
  if(run.event!=='schedule') return deny('MANUAL_DAY_NOT_BOUND');
  const started=Date.parse(run.run_started_at||'');
  if(!Number.isFinite(started)) return deny('INVALID_RUN_TIME');
  const runDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Athens',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(started));
  if(runDay!==today) return deny('RUN_DAY_EXPIRED');
  if(!Array.isArray(jobs)) return deny('INVALID_JOB_EVIDENCE');
  const writers=jobs.filter(j=>j?.name==='refresh-and-commit-snapshot');
  if(writers.length!==1) return deny('WRITER_NOT_UNIQUE');
  const writer=writers[0];
  if(writer.conclusion!=='failure'||!Array.isArray(writer.steps)) return deny('WRITER_NOT_FAILED');
  const find=name=>writer.steps.filter(s=>s?.name===name);
  const gates=['Resolve day key','Bind admitted writer to successful read-only regression','Commit independent LIVE/FT snapshot checkpoint'];
  if(gates.some(name=>{const s=find(name);return s.length!==1||s[0].conclusion!=='success';})) return deny('TRUTH_CHECKPOINT_NOT_ESTABLISHED');
  if(writer.run_id!==run.id || writer.run_attempt!==run.run_attempt) return deny('WRITER_ATTEMPT_MISMATCH');
  const resolved=find('Resolve day key')[0];
  const resolvedAt=Date.parse(resolved.completed_at||'');
  if(!Number.isFinite(resolvedAt)) return deny('DAY_RESOLUTION_TIME_MISSING');
  const resolvedDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Athens',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(resolvedAt));
  if(resolvedDay!==today) return deny('RESOLVED_DAY_EXPIRED');
  const repair=find('Repair derived details after verified history preparation');
  if(repair.length!==1||!['failure','skipped'].includes(repair[0].conclusion)) return deny('RECOVERY_NOT_REQUIRED_OR_UNKNOWN');
  return {eligible:true,reason:'INTRADAY_RECOVERY_INTERRUPTED',dayKey:today,runId:run.id,runAttempt:run.run_attempt,sourceSha:run.head_sha};
}

 // A completed repair receipt prevents repeat application of the same upstream
 // attempt. It does not certify publication or upstream data completeness.
export function classifyRecoveryReplay(receipt, admission) {
  if(admission?.eligible!==true||!Number.isSafeInteger(admission.runId)||admission.runId<=0||
     !Number.isSafeInteger(admission.runAttempt)||admission.runAttempt<=0||
     !/^[a-f0-9]{40}$/.test(admission.sourceSha||'')||
     !/^\d{4}-\d{2}-\d{2}$/.test(admission.dayKey||''))throw Error('INVALID_RECOVERY_ADMISSION');
  if(receipt===null)return {apply:true,reason:'NO_PREVIOUS_RECOVERY_RECEIPT'};
  if(!receipt||receipt.schema!=='ai-matchlab.bounded-recovery-attempt.v1'||
     receipt.dayKey!==admission.dayKey||!Array.isArray(receipt.attempts))throw Error('INVALID_RECOVERY_ATTEMPT_LEDGER');
  const keys=new Set();
  for(const entry of receipt.attempts){
    if(!entry||!Number.isSafeInteger(entry.runId)||entry.runId<=0||
       !Number.isSafeInteger(entry.runAttempt)||entry.runAttempt<=0||
       !/^[a-f0-9]{40}$/.test(entry.sourceSha||'')||
       entry.state!=='REPAIR_COMMITTED')throw Error('INVALID_RECOVERY_ATTEMPT_ENTRY');
    const key=entry.runId+':'+entry.runAttempt;
    if(keys.has(key))throw Error('DUPLICATE_RECOVERY_ATTEMPT_ENTRY');
    keys.add(key);
    if(entry.runId===admission.runId&&entry.runAttempt===admission.runAttempt&&entry.sourceSha!==admission.sourceSha)throw Error('RECOVERY_ATTEMPT_SOURCE_CONFLICT');
  }
  if(keys.has(admission.runId+':'+admission.runAttempt))return {apply:false,reason:'RECOVERY_ATTEMPT_ALREADY_COMMITTED'};
  return {apply:true,reason:'NEW_RECOVERY_ATTEMPT'};
}
