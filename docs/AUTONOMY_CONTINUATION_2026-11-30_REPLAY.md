# Canonical reconciliation and interrupted producer continuation

## #391 / production coverage

Verified head `43baa74ab2d3b01dfb74dbcb3dc6c474642fdd52`: 10/10 successful checks, merge state CLEAN, no unresolved review threads. Merged with expected-head protection at `3f0a9829eead9091b3055a5c9a8d28204819a928`. Main full-engine regression run `46362437986` succeeded.

Read-only public verification: 30-Nov manifest `246a1317f5c788cb87b4f29fe207149a56b2fdc420f9b100c307327f4f1c3cb8` matched GitHub exactly; 75 fixtures, 75 Details, zero missing Details. Health endpoint returned ok. This is publication parity, NOT complete provider coverage. Committed readiness still reported `provider_discovery_missing`; #9 still reported 67 B2 opponent standings gaps. Existing Intraday `46361151510` started before #391. Dispatched normal Intraday `46363531581` on main (head `8f4a8d444080c2abf6311709d7fed4b970b4014e`), retaining admission and shared writer queue. Completion and new discovery evidence must be verified; no Daily rerun or gate bypass.

## #387 canonical and.1 reconciliation

Downloaded original artifact `15309795259` from Daily `46239729048`, SHA-256 `4ae68eaacf572b9fc97225743c1a9aaccfaff705c91875e6667b32ecc6fce89a`; verified all 23,690 file hashes before local extraction. Exact and.1 saved/current hashes: `2bbcee656cbc13d5f03f9d53a016c3a62c52ce1b30b154a673ccbb4ffb7989f7` current; `4e5e7d75dcce8773f74e422a79262acf658bf6ba2494b279cc488cdd34cc515e` saved.

The current file contains exact-native scheduled -> FT advancement for `cid_and1_sportingescaldes_carroi_20261129` / `jeXti0uS` (2-1) and `cid_and1_penya_atleticescaldes_20261129` / `MwOCov3k` (1-0). The new qualifier requires unchanged fixture inventory/order, canonical IDs, native bindings, kickoff, teams, predictions and other immutable fields. It rejects terminal rewrites, invalid scores, regressed observations and absent exact-source refresh proof. Only null/absent penalties and decidedBy are treated equivalently. It never writes canonical or grants publication authority.

The replay workflow now retains current canonical, rebuilds the dated snapshot with existing preserve-Value export, regenerates the invariant report and executes the original prepublish, FT, staged-release and promotion gates in the ephemeral runner. All original Value and plan evidence is hash-checked byte for byte afterward. No production publishing credentials or repository writes are added. This supersedes the byte-equality-only replay in #387; production recovery is not yet approved by this evidence alone.

Local archived-data qualification passed export, 326 canonical / 325 published fixture FT parity, snapshot invariants, prepublish and staged-release validation. An initial stale invariant failed closed; running the existing invariant producer after export fixed it. Local sparse checkout initially lacked identity files; restored exact committed identity data and exact CRLF bytes required by the pinned reviewed alias hash, without altering the pin. No source authority changed.

## #178 bounded real-producer interruption equivalence

Added a disposable sandbox harness invoking real `buildPlanCShadowDayArtifact` and `settlePlanCShadow`. It independently builds a clean baseline, crashes after the real settlement producer writes, before checkpoint completion, corrupts the incomplete output, creates a fresh workspace, restores the frozen producer archive, reruns mutable settlement and the final day builder, and compares all three output files byte for byte. Hashes bind the full declared seed input inventory and the fixed replay clock through the existing checkpoint contract. Corrupted prediction signatures fail the actual producer validation. All temporary workspaces are removed.

Real committed Plan C dataset qualification passed: frozen producer skipped; settlement and final builder executed. One local sample: baseline 315.56 ms, resume 274.34 ms, 41.22 ms saved. This small bounded measurement is not evidence of multi-hour Daily savings. `fullDailyQualified`, `productionResumeAuthorized` and `publicationAuthorized` remain false. Full Daily #953 stage-26 capture, every producer IO/freshness contract, independent source-code compatibility, all mandatory final publication gates and public read-after-write remain required. Production Daily remains unchanged.

Focused local suite: 30/30 pass across canonical terminal negatives, real producer equivalence, fresh-runner restoration and Plan C settlement guards. CI must independently qualify the replay and full engine regression before merge.

## Remaining work

- #374 remains draft: 245 missing native team bindings, 158 unresolved exact fixture bindings. Do not activate strict readiness from league totals or guessed identity links.
- #335 remains pending source-bound historical audit and recovery validation; no destructive historical repair applied.
- #9: new Intraday discovery must be inspected after run completion; 67 B2 gaps require trusted pre-match standings, not retrospective reconstruction of frozen observations.
- #387: verify CI gates on this implementation; public dated recovery has not been promoted.
- #178: bounded real-producer parity is partial implementation, not full Daily interrupted equivalence.
