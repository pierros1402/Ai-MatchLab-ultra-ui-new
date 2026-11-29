// Fail-closed admission for unattended full Daily recovery.
// A failed attempt is not a validated resume receipt.
export function recoveryAdmission({runs, writers, now, dayStart, limit=2}) {
  if (!Array.isArray(runs) || !Array.isArray(writers) ||
      !Number.isFinite(now) || !Number.isFinite(dayStart) ||
      dayStart > now || !Number.isInteger(limit) || limit < 1)
    return 'invalid_evidence';
  const all=[...runs,...writers];
  if(all.some(r=>!r || typeof r.status !== 'string')) return 'invalid_evidence';
  if(all.some(r=>r.status !== 'completed')) return 'active';
  const attempts=runs.filter(r=>r.event==='workflow_dispatch');
  if(attempts.some(r=>!Number.isFinite(Date.parse(r.created_at)))) return 'invalid_evidence';
  const recent=attempts.filter(r=>Date.parse(r.created_at)>=dayStart);
  if(recent.length>=limit) return 'retry_budget_exhausted';
  if(attempts.some(r=>now-Date.parse(r.created_at)<20*60*1000)) return 'cooldown';
  return 'dispatch';
}
