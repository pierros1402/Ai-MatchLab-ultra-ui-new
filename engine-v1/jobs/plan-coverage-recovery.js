// Discovery is a coverage signal, never authority to manufacture canonical rows.
// Only explicitly provider-scoped identities count. Unscoped IDs and team-name
// resemblance are not membership evidence. Conflicting IDs on one row and
// duplicate ownership across rows cannot certify membership.
export function missingFlashscoreMembership(requiredIds, rows, {dayKey, slug} = {}) {
  const owners = new Map();
  for (const row of rows || []) {
    if (row?.dayKey !== dayKey || row?.leagueSlug !== slug) continue;
    const values = [row.providerIds?.flashscore, row.sources?.flashscore?.sourceId];
    if (row.source === "flashscore") values.push(row.sourceId, row.sourceMatchId);
    const ids = [...new Set(values.filter(v => typeof v === "string" && v.length && v === v.trim()))];
    if (ids.length !== 1) continue;
    owners.set(ids[0], (owners.get(ids[0]) || 0) + 1);
  }
  return [...new Set(requiredIds || [])].filter(id => owners.get(id) !== 1).sort();
}

export function planCoverageRecovery({ dayKey, expected = new Map(), discovery, effectiveSlugs, canonicalCount, canonicalRows }) {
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
    for (const [slug, ids] of idsBySlug) {
      targets.set(slug, Math.max(targets.get(slug) || 0, ids.size));
    }
  }
  return [...targets].sort(([a], [b]) => a.localeCompare(b))
    .map(([slug, count]) => {
      const requiredIds = [...(idsBySlug.get(slug) || [])].sort();
      const missing = typeof canonicalRows === "function"
        ? missingFlashscoreMembership(requiredIds, canonicalRows(slug), {dayKey, slug}) : [];
      return {slug, expected:count, ...(typeof canonicalRows === "function" && requiredIds.length
        ? {requiredFlashscoreIds:requiredIds, missingFlashscoreIds:missing} : {})};
    })
    .filter(row => canonicalCount(row.slug) < row.expected || row.missingFlashscoreIds?.length);
}
