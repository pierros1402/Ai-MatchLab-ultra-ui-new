# Autonomous production — outstanding obligations

Checkpoint: 2026-12-06. This register records open obligations, not authorization to publish or deploy.

## LIVE/FT and settlement isolation — OPEN / BLOCKING
PR #408 candidate 99e6df9a68c7f965c188c964496391fa2ddb2548 failed full regression (3846/3848; run 47665868779). The existing settlement contract protects early verified result persistence and comparison-only promotion. Reordering alone transfers failure dependency. Both changed files restored exactly at 869388e9f880cc954f757feeffd37c0f23d7deeb. Preserve both lanes, with independently verified input binding, scoped writes, failure custody and public parity. Test failure in each lane independently, stale input, conflicting writes, first publication, frozen picks, verified FT and retry idempotency before merge. Do not waive the existing settlement contract.

## Remaining obligations
- OPEN: shorten writer critical section; measure actual duration and queue delay.
- OPEN: isolate history custody without dropping intermediate evidence or recovery verification.
- OPEN: independent publication retry with source binding and public parity.
- OPEN: qualify coverage recovery, detail-ready publication and Unified candidate validation for current architecture; old PR-specific skips are not passes.
- OPEN: verify production execution of PR #405 priority and #407 read-only preflight, including timing.
- OPEN: public UI parity and readiness; historical incidents must not be deleted or retroactively converted into predictions.
- OPEN: permanent master-plan integration and closure evidence for every obligation.

No overall autonomy closure while obligations remain open. No skipped required qualification counted as passed.

## Qualification progress — 2026-12-06
- Read-only preflight: reusable same-repository PR qualification implemented at 60a849867ea090fd44ab91df4321288a42856eb5; run 47670137967 succeeded.
- Coverage recovery: reusable qualification implemented at 488d29df13a5e38b333a1f84b299e37d166c6457; run 47671459474 succeeded with NO_DEFICIT_POSITIVE_RECOVERY_NOT_EXERCISED, 266 preserved, zero additions/residual/writes. Positive recovery and exact provider membership certification remain OPEN.
- Detail-ready publication: reusable qualification implemented at a7628d02cb1d69b8cef36f0b2a36296146c0d33c. Actual execution pending. Positive expansion must be distinguished from a no-deferred-fixture run; both require frozen Value and fixture/detail parity checks. This also exercises explicit deferred inline Value recovery.
- Unified operational qualification: OPEN. Existing PR 396 workflow binds an exact historical merge base and a 68-path release contract. Do not remove these pins from the historical evidence; build a separate reusable qualification with independent current-input and frozen replay coverage.
- Deferred Value recovery: existing settlement-first safety retained. Candidate code and downstream guard tests passed before latest qualification changes. Recovery after intermediate failures and independently verified LIVE/FT publication remain OPEN.
