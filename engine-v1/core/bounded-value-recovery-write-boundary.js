// Only exact day-specific publication artifacts can be committed by this lane.
// Local derived details are retained by history custody, not published as source.
export function classifyRecoveryWrite({day,path,status,assessmentIds=[],detailIds=[]}){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day)throw Error('INVALID_RECOVERY_DAY');
  if(typeof path!=='string'||path.includes('\\')||path.split('/').some(s=>!s||s==='.'||s==='..')||!['A','M','D'].includes(status))return 'DENY';
  const root='data/deploy-snapshots/'+day+'/';
  const id=/^cid_[A-Za-z0-9_]+$/;
  if(path===root+'value.json'||path===root+'value-audit.json')return 'DENY';
  if(status!=='D'&&[root+'manifest.json',root+'odds.json',root+'value-data-recovery.json',root+'invariant-report.json','data/foundation-integrity/'+day+'.json','data/build-reports/'+day+'.json'].includes(path))return 'PUBLISH';
  for(const [prefix,mode,ids] of [[root+'details/','PUBLISH',detailIds],['data/details/'+day+'/','CUSTODY',detailIds],['data/odds-memory/','PUBLISH',assessmentIds]]){
    if(!path.startsWith(prefix)||!path.endsWith('.json')||status==='D')continue;
    const key=path.slice(prefix.length,-5);
    if(id.test(key)&&ids.includes(key))return mode;
  }
  return 'DENY';
}
