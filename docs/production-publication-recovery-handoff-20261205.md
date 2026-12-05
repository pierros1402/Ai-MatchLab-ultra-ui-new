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
