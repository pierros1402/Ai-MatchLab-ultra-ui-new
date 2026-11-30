# Autonomy continuation: coverage and checkpoint recovery

Baseline: main `d392905b6ba69ae0b33a2ecf202ee75604a3dba8`, inspected 2026-11-30.

## Coverage check

System Health #9 at `2026-11-30T05:23:30.232Z` reports one coverage error and 67 B2 fixtures without trusted opponent standings. The committed coverage-readiness artifact has `provider_discovery_missing`, not a proven count of absent fixtures. Daily produces independent discovery; Intraday previously rebuilt readiness without acquiring missing discovery after rollover.

The new recovery helper runs before Intraday readiness. It acquires offsets -1, 0, 1 only for the current Athens day, requires an explicit successful feed and exactly one successful response per requested offset, checks rollover again, and atomically writes only `competition-discovery/<day>.json`. Existing valid discovery is retained. Failed, partial, duplicate or malformed feed evidence produces no write. Historical days require archived evidence. No registry, canonical fixtures or Value are changed by this helper. Both existing Intraday commit boundaries admit only the selected discovery day, under the existing writer queue.

Recovery fills missing evidence; it does not assert full fixture identity coverage. Existing known-competition shortfalls, unresolved competitions and Value gates still apply. This PR does not activate the stricter draft #374 identity contract or refresh existing discovery freshness policy.

## Checkpoint recovery check

The graph permits empty declared file-input lists, but checkpoint creation and archive verification previously rejected them. Both now consistently support empty inputs, retaining nonempty output inventories, producer/contract/day/dependency binding and content hashes. This is an isolated contract correction, not permission to reuse unobserved external sources.

`stageArchive` now verifies the byte length and SHA-256 of the bytes it actually materializes, closing output drift between the earlier archive verification pass and the staging read. Drift removes partial staging and throws. Tests cover exact source-free stage recovery, idempotence, corruption and a deterministic mutation between verification and staging.

Production stage resume remains disabled. #178 still requires a complete real per-stage IO and freshness contract, source-bound real producer capture, independent cross-run interrupted replay, measured time savings, exact baseline parity, and fresh final publication/public endpoint gates.

## Workflow failure check

- Daily run `46315641435`: scheduled admission reached 00:08 Athens, outside 17:00–18:50; no publication performed. This PR preserves admission policy.
- Intraday run `46311112578`: pinned runtime preflight could not read `data/value-comparison/2026-11-29.json` from `87a8a9db6d871aa139e38a8174022488ccafbfbb`; later public parity failed. Subsequent Intraday run `46356258297` succeeded. No blanket retry or full Daily rerun was launched.
- #387 replay run `46280629191`: `Current canonical input differs from the saved run: data/canonical-fixtures/2026-11-29/and.1.json`. That is a valid fail-closed provenance rejection. This PR does not overwrite current truth with the archive or relax replay equality.
- #374: draft strict identity audit, exact bindings/native identity reconciliation outstanding; R04 remains open.
- #335: source-bound audit and safe recovery validation for historical application remain outstanding. No historical repair applied.

## Validation

61 local coverage/checkpoint tests passed across the new helper, discovery builder, active competition policy/integration, runtime release preflight, checkpoint contract and artifact store. 112 broader checkpoint tests passed across static import graph, artifact cache contract, runtime invocations, transport, cross-run admission and dependency-aware recovery. Counts are per command and may overlap imported test modules.

Windows cannot create the symlinks required by existing negative tests. Local commands used `--test-skip-pattern=symlink`; those tests remain unchanged and must pass in Linux CI. No source pin was changed: Windows checkout line endings were normalized locally before source-byte tests.

```sh
node --test --test-skip-pattern=symlink engine-v1/jobs/recover-intraday-discovery-day.test.js engine-v1/core/daily-resume-artifact-store.test.mjs engine-v1/core/daily-resume-contract.test.mjs engine-v1/jobs/prepare-intraday-runtime-release.test.js engine-v1/system-health/active-competition-completeness-policy.test.js engine-v1/system-health/active-competition-completeness-integration.test.js engine-v1/jobs/discover-provider-competitions-day.test.js
node --test --test-skip-pattern=symlink engine-v1/core/daily-resume-static-import-graph.test.mjs engine-v1/core/daily-resume-artifact-cache-contract.test.mjs engine-v1/core/daily-resume-runtime-invocations.test.mjs engine-v1/core/daily-resume-transport.test.mjs engine-v1/core/daily-resume-crossrun-admission.test.mjs engine-v1/core/daily-resume-dependency-aware-advisory.test.mjs
```

No production data, frozen Value choices, source authority, model thresholds, integrity gates or public snapshots were modified during this work. A code PR is not production autonomy certification.
