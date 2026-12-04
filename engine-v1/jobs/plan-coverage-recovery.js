// Discovery is a coverage signal, never authority to manufacture canonical rows.
export function planCoverageRecovery({ dayKey, expected = new Map(), discovery, effectiveSlugs, canonicalCount }) {
  const scope = new Set(effectiveSlugs);
  const targets = new Map();
  for (const [slug, count] of expected) {
    if (scope.has(slug) && Number.isSafeInteger(count) && count > 0) targets.set(slug, count);
  }
  if (discovery?.schema === "ai-matchlab.provider-competition-discovery.v1" &&
      discovery.ok === true && discovery.dayKey === dayKey &&
      discovery.provider === "flashscore" && Array.isArray(discovery.competitions)) {
    const idsBySlug = new Map();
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
  return [...targets].filter(([slug, count]) => canonicalCount(slug) < count)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([slug, count]) => ({ slug, expected: count }));
}
