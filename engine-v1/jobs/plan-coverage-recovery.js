// Discovery is a coverage signal, never authority to manufacture canonical rows.
// Only explicitly provider-scoped identities count. Unscoped IDs and team-name
// resemblance are not membership evidence. Conflicting IDs on one row and
// duplicate ownership across rows cannot certify membership.
export function missingFlashscoreMembership(requiredIds, rows, {dayKey, slug} = {}) {
  const owners = new Map();
  for (const row of rows || []) {
    if (row?.dayKey !== dayKey) continue;
    const values = [row.providerIds?.flashscore, row.sources?.flashscore?.sourceId];
    if (row.source === "flashscore") values.push(row.sourceId, row.sourceMatchId);
    const ids = [...new Set(values.filter(v => typeof v === "string" && v.length && v === v.trim()))];
    for (const id of ids) {
      const entries = owners.get(id) || [];
      entries.push({slug:row.leagueSlug, valid:ids.length === 1});
      owners.set(id, entries);
    }
  }
  return [...new Set(requiredIds || [])].filter(id => {
    const entries = owners.get(id) || [];
    return entries.length !== 1 || !entries[0].valid || entries[0].slug !== slug;
  }).sort();
}

export function planCoverageRecovery({ dayKey, expected = new Map(), discovery, effectiveSlugs, canonicalCount, canonicalRows, canonicalDayRows }) {
  const idsBySlug = new Map();
  const scope = new Set(effectiveSlugs);
  const targets = new Map();
  for (const [slug, count] of expected) {
    if (scope.has(slug) && Number.isSafeInteger(count) && count > 0) targets.set(slug, count);
  }
  if (discovery?.schema === "ai-matchlab.provider-competition-discovery.v1" &&
      discovery.ok === true && discovery.dayKey === dayKey &&
      discovery.provider === "flashscore" && Array.isArray(discovery.competitions)) {
    for (const row of discovery.competitions) {
      const slug = row?.canonicalSlug;
      if (!scope.has(slug) || row.classification !== "known_active" ||
          row.publicationEligible !== true || row.acquisitionEligible !== true ||
          !Number.isSafeInteger(row.targetDayFixtureCount) || row.targetDayFixtureCount <= 0 ||
          !Array.isArray(row.targetDaySourceIds)) continue;
      const ids = row.targetDaySourceIds;
      if (ids.length !== row.targetDayFixtureCount ||
          ids.some(id => typeof id !== "string" || !id.trim() || id !== id.trim()) ||
          new Set(ids).size !== ids.length) continue;
      const union = idsBySlug.get(slug) || new Set();
      for (const id of ids) union.add(id);
      idsBySlug.set(slug, union);
    }
    const claimedBy = new Map();
    for (const [slug, ids] of idsBySlug) {
      for (const id of ids) {
        if (claimedBy.has(id) && claimedBy.get(id) !== slug) {
          throw Error("coverage_discovery_cross_league_identity_conflict:" + id);
        }
        claimedBy.set(id,slug);
      }
    }
    for (const [slug, ids] of idsBySlug) {
      targets.set(slug, Math.max(targets.get(slug) || 0, ids.size));
    }
  }
  const dayRows = typeof canonicalDayRows === "function" ? canonicalDayRows() : null;
  return [...targets].sort(([a], [b]) => a.localeCompare(b))
    .map(([slug, count]) => {
      const requiredIds = [...(idsBySlug.get(slug) || [])].sort();
      const membershipEnabled = dayRows !== null || typeof canonicalRows === "function";
      const missing = membershipEnabled
        ? missingFlashscoreMembership(requiredIds, dayRows ?? canonicalRows(slug), {dayKey, slug}) : [];
      return {slug, expected:count, ...(membershipEnabled && requiredIds.length
        ? {requiredFlashscoreIds:requiredIds, missingFlashscoreIds:missing} : {})};
    })
    .filter(row => canonicalCount(row.slug) < row.expected || row.missingFlashscoreIds?.length);
}
