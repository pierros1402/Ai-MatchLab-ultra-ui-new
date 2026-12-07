import fs from 'node:fs';
import { normalizedMarket } from './unified-shadow.js';

const policy = JSON.parse(fs.readFileSync(new URL('./market-selected-plan-a-policy.json', import.meta.url), 'utf8'));
export const MARKET_SELECTED_PLAN_A_ID = policy.policyId;

/**
 * Candidate-only router for already validated pre-kickoff source selections.
 * It does not certify source evidence, activate publication, or modify source rows.
 * The caller must enforce existing capture/identity/fixture/audit/settlement gates.
 */
export function routeMarketSelectedPlanA({ day, sources }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error('market_plan_a_invalid_day');
  const required = ['B', 'A2'];
  for (const key of required) {
    const source = sources?.[key];
    if (source?.date !== day || source.ok !== true || !Array.isArray(source.picks) ||
        source.count !== source.picks.length) throw Error('market_plan_a_invalid_source_' + key);
  }
  const slots = new Map(), conflicts = new Set(), decisions = [];
  for (const key of required) {
    for (const [index, row] of sources[key].picks.entries()) {
      const normalized = normalizedMarket(row);
      if (!normalized) continue;
      const [market, pick] = normalized;
      if (policy.sourceByMarket[market] !== key || !policy.allowedSelections[market]?.includes(pick)) continue;
      const cid = row.canonicalMatchId || row.matchId;
      if (typeof cid !== 'string' || !/^cid_[A-Za-z0-9_]+$/.test(cid)) throw Error('market_plan_a_invalid_canonical_id');
      const slot = cid + '|' + market;
      if (slots.has(slot)) conflicts.add(slot);
      else slots.set(slot, { canonicalMatchId: cid, market, pick, source: key, sourceIndex: index });
    }
  }
  const selections = [];
  for (const [slot, row] of slots) {
    if (conflicts.has(slot)) decisions.push({ ...row, reason: 'duplicate_or_conflicting_source_slot', accepted: false });
    else { selections.push(row); decisions.push({ ...row, accepted: true }); }
  }
  selections.sort((a,b) => (a.canonicalMatchId+'|'+a.market).localeCompare(b.canonicalMatchId+'|'+b.market));
  return { date: day, policyId: MARKET_SELECTED_PLAN_A_ID, publicLabel: 'Plan A',
    publicationAuthorized: false, status: 'CANDIDATE_ONLY', count: selections.length, selections, decisions };
}
