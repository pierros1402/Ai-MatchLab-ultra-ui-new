// Cross-check published claims against per-fixture diagnostics. Partial input
// coverage is a reported state, never a reason to invent inputs or hide picks.
// The snapshot is supplied separately by a trusted caller, never by the
// publication payload. Resolution is one hop and does not rewrite evidence.
function publicationAliasIndex(snapshot, day, readinessIds, fail) {
  const aliases = new Map();
  if (snapshot === undefined) return aliases;
  const rows = snapshot?.fixtures;
  if (snapshot?.ok !== true || snapshot.date !== day ||
      !Array.isArray(rows) || snapshot.count !== rows.length) {
    fail('PUBLICATION_SNAPSHOT_INVALID'); return aliases;
  }
  const valid = id => typeof id === 'string' && id.length > 0 && id === id.trim();
  const ids = rows.map(row => row?.canonicalId || row?.matchId);
  const current = new Set(ids);
  if (ids.some(id => !valid(id)) || current.size !== ids.length ||
      ids.some(id => !readinessIds.has(id))) {
    fail('PUBLICATION_SNAPSHOT_IDENTITY_INVALID'); return aliases;
  }
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i], id = ids[i];
    if (row.canonicalId && row.matchId && row.canonicalId !== row.matchId) {
      fail('PUBLICATION_SNAPSHOT_IDENTITY_INVALID'); continue;
    }
    const list = row.canonicalAliases === undefined ? [] : row.canonicalAliases;
    if (!Array.isArray(list) || list.some(alias => !valid(alias)) ||
        new Set(list).size !== list.length) {
      fail('PUBLICATION_SNAPSHOT_ALIAS_INVALID'); continue;
    }
    for (const alias of list) {
      if ((current.has(alias) || readinessIds.has(alias)) && alias !== id ||
          aliases.has(alias) && aliases.get(alias) !== id) {
        fail('PUBLICATION_SNAPSHOT_ALIAS_CONFLICT'); continue;
      }
      aliases.set(alias, id);
    }
  }
  return aliases;
}

export function auditValuePublication(payload, {snapshot} = {}) {
  const errors = [];
  const readiness = payload?.dataReadiness;
  const plan = payload?.unifiedPlan;
  const rows = readiness?.rows;
  const fail = code => errors.push(code);
  if (!Array.isArray(rows) || !plan) return {ok:false, errors:['PUBLICATION_INPUTS_MISSING']};
  if (readiness.date !== payload.date || plan.date !== payload.date) fail('PUBLICATION_DAY_MISMATCH');
  const ids = rows.map(row => row.canonicalId);
  if (ids.some(id => !id) || new Set(ids).size !== ids.length) fail('READINESS_IDENTITIES_NOT_UNIQUE');
  const universe = readiness.fixtureUniverse;
  if (!universe || universe.count !== rows.length || !Array.isArray(universe.canonicalIds)
      || JSON.stringify([...universe.canonicalIds].sort()) !== JSON.stringify([...ids].sort())) fail('READINESS_UNIVERSE_MISMATCH');
  const byReason = {};
  for (const row of rows) {
    if (!Array.isArray(row.reasons) || !['READY','INSUFFICIENT_DATA','NOT_APPLICABLE'].includes(row.status)) {
      fail('READINESS_ROW_INVALID'); continue;
    }
    if (row.status === 'READY' && row.reasons.length || row.status === 'INSUFFICIENT_DATA' && !row.reasons.length) fail('READINESS_STATUS_REASON_MISMATCH');
    if (row.status !== 'NOT_APPLICABLE') for (const reason of row.reasons) byReason[reason] = (byReason[reason] || 0) + 1;
  }
  const applicable = rows.filter(row => row.status !== 'NOT_APPLICABLE');
  const ready = applicable.filter(row => row.status === 'READY').length;
  const complete = applicable.length > 0 && ready === applicable.length;
  const summary = {fixtures:rows.length,applicable:applicable.length,ready,insufficient:applicable.length-ready,byReason};
  for (const key of ['fixtures','applicable','ready','insufficient']) if (readiness.summary?.[key] !== summary[key]) fail('READINESS_SUMMARY_'+key.toUpperCase());
  const sorted = object => JSON.stringify(Object.entries(object || {}).sort(([a],[b])=>a.localeCompare(b)));
  if (sorted(readiness.summary?.byReason) !== sorted(byReason)) fail('READINESS_REASON_COUNTS_MISMATCH');
  if (readiness.complete !== complete) fail('READINESS_COMPLETENESS_MISMATCH');
  const available = plan.status === 'AVAILABLE';
  if (plan.analysisComplete !== (available && complete)) fail('ANALYSIS_COMPLETENESS_MISMATCH');
  const picks = Array.isArray(plan.picks) ? plan.picks : [];
  if (plan.count !== picks.length) fail('PUBLICATION_PICK_COUNT_MISMATCH');
  if (plan.zeroPicksCertified !== (available && complete && picks.length === 0)) fail('ZERO_PICKS_CERTIFICATION_MISMATCH');
  const readinessIds = new Set(ids);
  const aliases = publicationAliasIndex(snapshot, payload.date, readinessIds, fail);
  const resolve = id => readinessIds.has(id) ? id : aliases.get(id);
  const selected = new Set(), markets = new Map();
  for (const pick of picks) {
    const id = resolve(pick.canonicalMatchId || pick.matchId);
    if (pick.canonicalMatchId && pick.matchId && resolve(pick.matchId) !== id) fail('PUBLICATION_PICK_IDENTITY_INVALID');
    const key = [id,pick.market,pick.pick].join('|');
    if (!id || !readinessIds.has(id) || selected.has(key)) fail('PUBLICATION_PICK_IDENTITY_INVALID');
    selected.add(key);
    const market = [id,pick.market].join('|');
    if (markets.has(market) && markets.get(market) !== pick.pick) fail('PUBLICATION_OPPOSING_SELECTIONS');
    markets.set(market,pick.pick);
    const scores = pick.sourceScores || {};
    const pair = (a,b) => Number.isFinite(scores[a]) && Number.isFinite(scores[b]) && scores[a] >= .75 && scores[b] >= .75;
    if (!pair('A','A2') && !pair('B','B2')) fail('PUBLICATION_U1_SCORE_FLOOR_VIOLATED');
    const observed = Date.parse(pick.firstObservedAt), kickoff = Date.parse(pick.kickoffUtc);
    if (!Number.isFinite(observed) || !Number.isFinite(kickoff) || observed > kickoff - 60000) fail('PUBLICATION_PREMATCH_EVIDENCE_MISSING');
    const references = (plan.records || []).filter(r=>r.signature === pick.publicationRecord);
    if (!/^[a-f0-9]{64}$/.test(pick.publicationRecord || '') || references.length !== 1) fail('PUBLICATION_RECORD_REFERENCE_MISSING');
    else if (!Number.isFinite(Date.parse(references[0].generatedAt)) || Date.parse(references[0].generatedAt) !== observed) fail('PUBLICATION_OBSERVATION_TIME_MISMATCH');
  }
  return {ok:errors.length===0,errors:[...new Set(errors)],date:payload.date,
    coverageStatus:complete?'COMPLETE':'INCOMPLETE',summary,publishedPicks:picks.length,
    zeroPicksCertified:available&&complete&&picks.length===0,
    certifies:'publication_consistency_only_not_upstream_model_accuracy',predictionsChanged:false};
}

export function requireValuePublicationIntegrity(payload, options) {
  const audit = auditValuePublication(payload, options);
  if (!audit.ok) throw new Error('VALUE_PUBLICATION_INTEGRITY:'+audit.errors.join(','));
  return audit;
}
