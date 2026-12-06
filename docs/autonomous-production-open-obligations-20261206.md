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
