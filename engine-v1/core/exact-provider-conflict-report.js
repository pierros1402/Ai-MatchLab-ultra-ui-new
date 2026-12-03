// A diagnostic quarantine inventory, not a canonical suppression authority.
// Never grants permission to publish, alter identity, or drop a fixture.
export function buildExactProviderConflictReport({dayKey, errors, writeRequested, candidateWriteCount, writesApplied}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey) || !Array.isArray(errors) ||
      typeof writeRequested !== "boolean" ||
      !Number.isSafeInteger(candidateWriteCount) || candidateWriteCount < 0 ||
      !Number.isSafeInteger(writesApplied) || writesApplied < 0 ||
      writesApplied > candidateWriteCount || (!writeRequested && writesApplied !== 0) ||
      (errors.length && writesApplied !== 0))
    throw new Error("invalid_exact_provider_conflict_report");
  const fixtures = new Map(), runErrors = [];
  for (const error of errors) {
    if (!error || typeof error.error !== "string" || !error.error)
      throw new Error("invalid_exact_provider_conflict_entry");
    const id = error.canonicalId;
    if (typeof id !== "string" || !id.trim()) {
      runErrors.push(error);
      continue;
    }
    if (!fixtures.has(id)) fixtures.set(id, []);
    fixtures.get(id).push(error);
  }
  return {
    schema: "ai-matchlab.exact-provider-conflict-report.v1",
    dayKey, status: errors.length ? "BLOCKED_PENDING_EVIDENCE" : "NO_RECONCILIATION_ERRORS",
    writeRequested, candidateWriteCount, writesApplied,
    fixtureQuarantineCandidates: [...fixtures.keys()].sort().map(canonicalId => ({
      canonicalId, disposition: "HOLD_FOR_INDEPENDENT_EVIDENCE",
      errors: fixtures.get(canonicalId)
    })),
    runErrors,
    authority: { canonicalIdentityMutation: false, fixtureSuppression: false, publication: false }
  };
}
