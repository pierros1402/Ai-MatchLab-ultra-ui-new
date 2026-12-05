# Production publication recovery — continuation §386

Date: 2026-12-05, Europe/Athens. Status: OPEN — PRODUCTION PUBLICATION FAILURE.

## Prior checkpoints retained
- PR400/401 merged; V49 verified; PR402 merged at 99d993785b8c33e486ae16583c365b85d7471c71, Plan C writer admission.
- Post-merge regressions 47488046294 and 47488046287 PASS (prior handoff).
- Intraday 47485813095, job 145567126080: stages through shadow candidate PASS; step 36 cancelled; step 45 failure; step 47 history preservation reported in progress by latest job query. Exact cancellation cause not established; retrieved logs incomplete (10,655,930 characters).
- Autonomous Value preparation 47494521196 job 145595259335: step 13 running, steps 9–12 PASS; 14–15 pending. No cancellation or competing dispatch authorized.
- 8947761d1244707c67fa06b8b96c0202e0a93ad3 persisted acquisition alarms/inputs (28 paths).

## Verified architecture gap
Existing engine-v1/core/publication-recovery-admission.mjs explicitly grants full-Daily admission only, not resume/publication authority. Existing watchdog validates immutable release and can sync valid Git publication or dispatch full Daily. Existing tools/publish-unified-value-day.sh builds unified production and comparison, finalizes, stages guarded outputs, commits and syncs. Do not duplicate watchdog or bypass its safeguards.

## Approved direction and constraints
Stabilize existing production orchestration, preserve all model policies, historical truth, source and identity contracts, UI and existing valid guards. Isolated branch only until source-bound regression and fault-injection evidence. Reuse existing writer serialization; do not create competing production writers. Add durable source-bound checkpoint validation, dependency invalidation, bounded stage retry, targeted recovery under same writer lock, atomic publication and public runtime coherence. Do not infer publication authority from stage PASS or from missing evidence. No fabricated retrospective picks. Proposed acceptance: cancellation/timeout/source failure recovery, no truth mutations, public runtime verification, seven autonomous days and 30-day observation (not yet certified).

## Next exact work
Identify actual Intraday workflow path and all callers of unified producer, audit stage timings and durable artifacts; distinguish persisted vs runner-local results. Implement and test fail-closed checkpoint validation before wiring recovery. Do not blindly increase timeout or rerun Daily. Update this note after each verified tranche. Main untouched by this branch; no production dispatch, merge or deploy. Existing Library handoff latest exact file not located; this repository note is a new continuation, not a replacement of historical notes.

## §387 — 2026-12-05, 10:32 Athens checkpoint
- Fresh GitHub jobs query: run 47494521196/job 145595259335 step 13 completed FAILURE, step 14 artifact upload SUCCESS, step 15 evidence preservation in progress. Do not dispatch competing work or cancel.
- Job logs returned 10,655,845 characters, ending mid identity-link JSON at 07:46:05 UTC; failure tail absent. Exact failure cause unconfirmed.
- Inspected branch source blobs: tools/publish-unified-value-day.sh 618ae5b4459f62c5fabbab588301893ef09a4fcd; engine-v1/core/publication-recovery-admission.mjs f2f7c366dd2fc85cf60e81023ce5fe0a70cf3b8b.
- Publication shell has sequential unified build, comparison build, finalization, guarded staging, commit/push, conditional snapshot sync, comparison sync. No explicit durable checkpoint/resume boundary in this shell. A successful build alone does not grant publication authority. Existing admission explicitly only grants full Daily.
- Next: inspect uploaded evidence and complete failure tail, then enumerate exact stage inputs/outputs and their durability before implementing checkpoint validator. Preserve current safeguards and prospective day constraints. No functional code changes, merge, dispatch or deploy in this tranche.

## §388 — 2026-12-05 checkpoint
- Implemented pure checkpoint evidence validator in engine-v1/core/publication-checkpoint-validator.mjs (commit 647edf069fce14b1c665c9e15d8db6f2a2ab675b) and 15 targeted tests in matching .test.mjs (commit 8c23750aea6248f6a54964d565f149da7daeac06).
- Tests written, not yet executed. Validator checks a contiguous prefix, source/day/input binding, output byte hashes and dependency chain; never grants publication authority. Caller contracts and input digest must be independently derived from trusted source; current stage names and disjoint output ownership are provisional pending actual producer contract inspection. No runtime wiring yet.
- Fresh job steps confirmed 47494521196 step 13 failed; steps 14 and 15 succeeded. Exact failure cause remains unconfirmed.
- Next: execute targeted tests, inspect actual producer output ownership and input manifests, correct contract if needed, identify failure tail, then wire durable checkpoint creation/recovery with writer lock. No main changes, production dispatch, merge or deploy authorized in this tranche.

## §389 — 2026-12-05
- Complete job log recovered (11,790,810 characters, filtered). At 08:27:36 UTC durable checkpoint archive commit 5264c3a3b4c1250a2198039206b787018bb2777e, manifest checkpoints/2026-12-05/47494521196/1/unified-production-record-captured-1796458799146-1/manifest.json, 161581 files. Unified result AVAILABLE, 11 picks, analysisComplete false, 1 record. Comparison returned ok:false with null outputs, then exit 1. Not a timeout. CLI omitted reason.
- Exact acquisition commit 8947761d1244707c67fa06b8b96c0202e0a93ad3 returned 404 for all four independent plan artifacts and comparison. Unified builder computes only; comparison still requires immutable Plan A and Plan B; Daily release gate requires all four direct artifacts and count parity. Runner-local missing state not independently inspected; exact reason hidden by old CLI. Do not synthesize legacy plans from captured records or relax Daily gate.
- Branch commits 5a07738ee2b3823ac476e638d28d2aebf0883fd4 (log failure reason and observation reason), b56556f4de202a76ce7859ae936f484effcc68f1 (early independent-plan prerequisite validation before costly capture). Prevention only; not production recovery. Tests not executed; verify plan payload shape and path parity before merge. Next: identify authoritative Daily plan materialization and writer orchestration; reconcile independent artifacts prospectively using existing freeze rules, or explicitly design a separate Unified-only release contract across all consumers. Recover archived evidence without retroactive publication. No main changes or dispatch/deploy.

## §390 — 2026-12-05
- Verified actual checkpoint validator path under engine-v1/core, not tools. Branch diverged from main (8 ahead, 3 behind before new commit).
- Functional CLI correction committed at 69429317a3d9aad8d6cb4d427863d22cf58e0ea4: standalone Value CLI requires explicit producer ok:true, logs reason, exits nonzero otherwise. Tests not yet executed.
- Identified existing authoritative four-plan producer refreshValueArtifactsDay in engine-v1/jobs/refresh-value-artifacts-day.js. It also writes snapshot/manifest and captures shadow; do not invoke blindly from unified publisher (writer/staged boundary mismatch). Next: identify Daily orchestration and integrate prerequisite materialization with correct writer/staging contract; test CLI failure/success and checkpoint tests. No main merge, dispatch or deploy. Production restoration remains OPEN.

## §391 — 2026-12-05
- Four branch-only corrections: de91ef0a154b6552702f969e28f0571680803f11 (A2/B2 CLI exit), 4c9c43471fa15315cb577e917f5f43dbb6e41d4b (refresh producer failure gates), cf781162928941a709db12ac96399b36850d3be2 (checkpoint tests in regression list), 82feb80a89e7b2ce0283a8266dd4b2c844aea6fa (autonomous publication requires successful repair and not cancelled).
- Actual failed workflow: .github/workflows/value-data-alarm.yml, run 47494521196. Daily owns rollover and four-plan materialization via daily-deploy-snapshot.yml, refresh-value-artifacts-day.js after final canonical snapshot export, followed by Details rebuild, re-export, mirror and release gates. Autonomous repair does not materialize those plans. Do not copy compute-only records into frozen plans or bypass Daily release ownership. Need exact Daily failure evidence and repair of the Daily path, plus test execution. Workflow-specific run-list API query rejected by connector. No production dispatch/merge/deploy; tests pending.

## §392 — PR403 regression reconciliation, 2026-12-05
- Draft PR403 opened on head 9e65eb3acaaa3bd1a0740f87235dfd7b03a0d3d6. Initial CI: 3 successful, 2 failed, 3 skipped. Full engine 3836/3839 passed (594 test files); static graph 34/35 passed. Logs identify exactly three engine failures: stale static graph source hash, stale import workflow assertion, stale V49 producer binding.
- Commits 247442c3143a5ae4e7430d5c0d76f26dd5af971a (assert explicit repair/cancellation and import gates), 7e748aa128b01263a2fffdbafc99387244e416ec (rebind three changed graph nodes, exact unchanged lexical edges, no authority changes), c360ccc25a937f5afc1d7e07308cfe61bcdf368d (new V50 candidate four producer SHA256 bindings, V49 preserved), f0f23f568141966c62c093c4e300ae31296561f4 (historical V49 and current V50 verification plus rejection tests). SHA256 computed over LF-normalized fetched UTF8 content at exact original PR head with known-vector self-test. All corrections pending CI; no claim of PASS until new head results. No merge/deploy. Actual Daily four-plan production recovery and checkpoint runtime integration remain open.
