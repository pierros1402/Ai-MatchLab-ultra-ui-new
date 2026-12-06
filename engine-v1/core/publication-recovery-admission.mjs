// Unattended full-Daily admission; never grants resume or publication authority.
const DAY=/^\d{4}-\d{2}-\d{2}$/;
const ACTIVE=new Set(['queued','in_progress','requested','waiting','pending']);
export function completeInventory(payload) {
  if (!Array.isArray(payload?.workflow_runs) ||
      !Number.isInteger(payload.total_count) ||
      payload.total_count !== payload.workflow_runs.length ||
      new Set(payload.workflow_runs.map(r=>r?.id)).size !== payload.total_count ||
      payload.workflow_runs.some(r=>!Number.isSafeInteger(r?.id)))
    throw Error('publication_recovery_inventory_incomplete');
  return payload.workflow_runs;
}
export function recoveryAdmission({runs, writers, now, dayStart, targetDay, limit=2, ignoreCooldown=false}) {
  if (!Array.isArray(runs) || !Array.isArray(writers) ||
      !Number.isFinite(now) || !Number.isFinite(dayStart) ||
      dayStart > now || !DAY.test(targetDay??'') || !Number.isInteger(limit) || limit < 1)
    return 'invalid_evidence';
  const all=[...runs,...writers];
  if(all.some(r=>!r || (r.status!=='completed' && !ACTIVE.has(r.status)))) return 'invalid_evidence';
  if(all.some(r=>r.status !== 'completed')) return 'active';
  const attempts=runs.filter(r=>r.event==='workflow_dispatch');
  if(attempts.some(r=>!Number.isFinite(Date.parse(r.created_at)) || Date.parse(r.created_at)>now)) return 'invalid_evidence';
  // Legacy runs lack exposed dispatch inputs. Conservatively count all
  // unbound attempts in the launch-day window, never infer their target.
  const relevant=attempts.filter(r=>{
    const bound=/^Daily deploy snapshot \| (\d{4}-\d{2}-\d{2})$/.exec(r.display_title??'');
    return bound ? bound[1]===targetDay : Date.parse(r.created_at)>=dayStart;
  });
  const count=relevant.reduce((n,r)=>n+Math.max(1,Number.isSafeInteger(r.run_attempt)?r.run_attempt:1),0);
  if(count>=limit) return 'retry_budget_exhausted';
  if(!ignoreCooldown && attempts.some(r=>now-Date.parse(r.created_at)<20*60*1000)) return 'cooldown';
  return 'dispatch';
}

// Controllers share the watchdog lock; queued siblings cannot acquire it
// until the current controller exits. Unknown workflows remain potential writers.
export function selectRecoveryWriters(runs, ownId) {
  if (!Array.isArray(runs) || !/^\\d+$/.test(String(ownId))) throw Error('publication_recovery_writer_inventory_invalid');
  const controllers=new Set(['.github/workflows/publication-watchdog.yml','.github/workflows/current-day-publication-guard.yml']);
  return [...new Map(runs.filter(r=>{
    if (!r || !Number.isSafeInteger(r.id)) throw Error('publication_recovery_writer_identity_invalid');
    if (String(r.id)===String(ownId)) return false;
    if (r.event==='pull_request') return false;
    // Exclude only queued siblings on the same serialization lane, not an
    // unexpectedly concurrent running controller or a different workflow.
    if (controllers.has(r.path) && ['queued','requested','waiting','pending'].includes(r.status)) return false;
    return true;
  }).map(r=>[r.id,r])).values()];
}
