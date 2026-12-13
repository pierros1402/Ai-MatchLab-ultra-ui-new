import fs from "fs";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";
import path from "path";

import { athensDayKey } from "../core/daykey.js";
import { refreshIntradayCoverageReadiness } from "./prepare-intraday-runtime-release.js";
import { recoverIntradayDiscoveryDay } from "./recover-intraday-discovery-day.js";
import { exportDeploySnapshotDay } from "./export-deploy-snapshot-day.js";
import { syncCanonicalFixturesToJsonDbDay } from "./sync-canonical-fixtures-to-json-db-day.js";
import { rebuildReconciledFixturesDay } from "./rebuild-reconciled-fixtures-day.js";
import { deriveValueFromOdds } from "./derive-value-from-odds.js";
import { runSnapshotInvariantCheck } from "./run-snapshot-invariant-check.js";
import { verifyArtifactFreshnessDay } from "./verify-artifact-freshness-day.js";
import { buildDayReport } from "./build-day-report.js";
import { resolveDataPath, ensureDir } from "../storage/data-root.js";
import { fixturesForSnapshotDay } from "../core/day-fixture-universe.js";
import {
  canBootstrapIntradayPublication,
  collectAuthoritativeWrongDayPublishedFixtureIds,
  collectMergedPublishedFixtureIds,
  intradayPublicationFixtureId,
  resolveIntradayPublishedUniverse,
  shouldExpandIntradayPublication
} from "../core/intraday-publication-universe.js";
import {
  isPreKickoffNonPlayed,
  sanitizePreKickoffNonPlayed
} from "../core/non-played-state.js";
import {
  applyBasicMutableStatusFields,
  synchronizeDetailStatusState
} from "../core/detail-status-sync.js";

function normalizeText(value) {
  return String(value || "").trim();
}

function isValidDayKey(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(normalizeText(value));
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function rowsOf(payload) {
  if (Array.isArray(payload)) return payload;

  for (const key of ["fixtures", "matches", "items"]) {
    if (Array.isArray(payload?.[key])) return payload[key];
  }

  return [];
}

export function publishedSnapshotState(dayKey, snapshotRoot = resolveDataPath("deploy-snapshots", dayKey)) {

  const publishedFixtures = rowsOf(
    readJsonSafe(
      path.join(snapshotRoot, "fixtures.json"),
      null
    )
  );

  const publishedManifest =
    readJsonSafe(
      path.join(
        snapshotRoot,
        "manifest.json"
      ),
      null
    );

  const snapshotDetailsDir = path.join(
    snapshotRoot,
    "details"
  );

  const publishedDetailIds =
    fs.existsSync(snapshotDetailsDir)
      ? fs.readdirSync(snapshotDetailsDir)
          .filter(name => name.endsWith(".json"))
          .map(name => name.slice(0, -".json".length))
          .sort()
      : [];

  return {
    publishedFixtures,
    publishedDetailIds,
    publishedManifest,
    // Parsing failure is not evidence of absence. Never bootstrap over an
    // existing empty, malformed, or partially written publication artifact.
    hasPublicationArtifacts:
      fs.existsSync(path.join(snapshotRoot, "fixtures.json")) ||
      fs.existsSync(path.join(snapshotRoot, "manifest.json")) ||
      publishedDetailIds.length > 0
  };
}

function strictCarryForwardIds(
  values,
  {
    stripJsonSuffix = false
  } = {}
) {
  if (
    values === null ||
    values === undefined
  ) {
    return {
      ok: true,
      ids: []
    };
  }

  if (!Array.isArray(values)) {
    return {
      ok: false,
      ids: []
    };
  }

  const ids =
    values.map(value => {
      const raw =
        normalizeText(value);

      return stripJsonSuffix
        ? raw.replace(
            /\.json$/iu,
            ""
          )
        : raw;
    });

  if (
    ids.some(id => !id) ||
    new Set(ids).size !==
      ids.length
  ) {
    return {
      ok: false,
      ids: []
    };
  }

  return {
    ok: true,
    ids:
      [...ids].sort()
  };
}

export function preservedIntradayPruneLedger({
  dayKey,
  manifest,
  publishedFixtures = [],
  publishedDetailIds = []
} = {}) {
  const empty = {
    authoritativeFixtureIds: [],
    legacyFixtureIds: []
  };

  const fixtureIds =
    (
      Array.isArray(
        publishedFixtures
      )
        ? publishedFixtures
        : []
    ).map(
      intradayPublicationFixtureId
    );

  const detailIds =
    strictCarryForwardIds(
      publishedDetailIds
    );

  const fixtureSet =
    new Set(
      fixtureIds
    );

  const publication =
    manifest
      ?.publicationUniverse ||
    {};

  const counts =
    manifest?.counts ||
    {};

  const valueGate =
    manifest?.valueGate ||
    {};

  const coherent =
    isValidDayKey(dayKey) &&
    manifest?.ok === true &&
    normalizeText(
      manifest?.date
    ) ===
      normalizeText(dayKey) &&
    normalizeText(
      manifest?.source
    ) ===
      "local_canonical_export" &&
    normalizeText(
      publication?.mode
    ) ===
      "intraday_status_only" &&
    fixtureIds.length > 0 &&
    fixtureIds.every(id => id) &&
    new Set(fixtureIds).size ===
      fixtureIds.length &&
    detailIds.ok &&
    detailIds.ids.length ===
      fixtureIds.length &&
    detailIds.ids.every(id =>
      fixtureSet.has(id)
    ) &&
    Number(
      publication
        ?.publishedFixtureCount
    ) ===
      fixtureIds.length &&
    Number(
      counts?.fixtures
    ) ===
      fixtureIds.length &&
    Number(
      counts?.details
    ) ===
      fixtureIds.length &&
    Number(
      counts
        ?.detailsMissingForFixtures
    ) ===
      0 &&
    valueGate?.ok === true &&
    valueGate
      ?.frozenIdentityBound ===
      true &&
    valueGate
      ?.frozenReleaseSafe ===
      true &&
    Number(
      valueGate
        ?.orphanPickCount
    ) ===
      0 &&
    Number(
      valueGate
        ?.missingMatchIdPickCount
    ) ===
      0;

  if (!coherent) {
    return empty;
  }

  const explicit =
    strictCarryForwardIds(
      publication
        ?.authoritativelyRemovedFixtureIds
    );

  const legacy =
    strictCarryForwardIds(
      publication
        ?.legacyPrunedFixtureIds
    );

  if (
    !explicit.ok ||
    !legacy.ok
  ) {
    return empty;
  }

  if (
    explicit.ids.length > 0 ||
    legacy.ids.length > 0
  ) {
    return {
      authoritativeFixtureIds:
        explicit.ids,
      legacyFixtureIds:
        legacy.ids
    };
  }

  const bootstrap =
    strictCarryForwardIds(
      manifest
        ?.orphanDetailsRemoved,
      {
        stripJsonSuffix:
          true
      }
    );

  if (
    !bootstrap.ok ||
    bootstrap.ids.length === 0 ||
    Number(
      counts
        ?.orphanDetailsRemoved
    ) !==
      bootstrap.ids.length ||
    bootstrap.ids.some(id =>
      fixtureSet.has(id)
    )
  ) {
    return empty;
  }

  return {
    authoritativeFixtureIds: [],
    legacyFixtureIds:
      bootstrap.ids
  };
}

function canonicalLeaguePayloadsForDay(
  dayKey
) {
  const canonicalDir =
    resolveDataPath(
      "canonical-fixtures",
      dayKey
    );

  if (!fs.existsSync(canonicalDir)) {
    return [];
  }

  return fs.readdirSync(
    canonicalDir,
    {
      withFileTypes: true
    }
  )
    .filter(entry =>
      entry.isFile() &&
      entry.name.endsWith(".json")
    )
    .sort((left, right) =>
      left.name.localeCompare(
        right.name
      )
    )
    .map(entry =>
      readJsonSafe(
        path.join(
          canonicalDir,
          entry.name
        ),
        null
      )
    )
    .filter(payload =>
      payload &&
      typeof payload === "object" &&
      !Array.isArray(payload)
    );
}

function runNodeScript(scriptPath, args = []) {
  const result = spawnSync(
    process.execPath,
    [scriptPath, ...args.map(String)],
    {
      stdio: "inherit",
      shell: false
    }
  );

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    throw new Error(`${scriptPath} failed with exit code ${result.status}`);
  }
}

function parseArgs(argv = []) {
  const out = {
    dayKey: normalizeText(argv[0]),
    chunks: 6,
    chunkSize: 12,
    daysBack: 1,
    daysForward: 14,
    rebuildDetails: false
  };

  for (const arg of argv.slice(1)) {
    const value = normalizeText(arg);

    if (value.startsWith("--chunks=")) {
      out.chunks = Number(value.slice("--chunks=".length));
    } else if (value.startsWith("--chunk-size=")) {
      out.chunkSize = Number(value.slice("--chunk-size=".length));
    } else if (value.startsWith("--days-back=")) {
      out.daysBack = Number(value.slice("--days-back=".length));
    } else if (value.startsWith("--days-forward=")) {
      out.daysForward = Number(value.slice("--days-forward=".length));
    } else if (value === "--no-rebuild-details") {
      out.rebuildDetails = false;
    } else if (value === "--defer-value-recovery") {
      out.deferValueRecovery = true;
    }
  }

  out.chunks = Number.isFinite(out.chunks) && out.chunks >= 0 ? Math.floor(out.chunks) : 6;
  out.chunkSize = Number.isFinite(out.chunkSize) && out.chunkSize > 0 ? Math.floor(out.chunkSize) : 12;
  out.daysBack = Number.isFinite(out.daysBack) && out.daysBack >= 0 ? Math.floor(out.daysBack) : 1;
  out.daysForward = Number.isFinite(out.daysForward) && out.daysForward >= 0 ? Math.floor(out.daysForward) : 14;

  return out;
}

export function authoritativePreKickoffNonPlayedRows(
  rows = []
) {
  if (!Array.isArray(rows)) return [];

  return rows
    .filter(row => isPreKickoffNonPlayed(row))
    .map(row => sanitizePreKickoffNonPlayed(row));
}

// Patch the mutable status fields and their signature projection together.
// This avoids a full rebuild while keeping details.basic and meta.signature
// in sync with authoritative fixture truth before snapshot export.
export function applyMutableStatusFields(
  basic,
  row
) {
  return applyBasicMutableStatusFields(basic, row);
}

function patchDetailsBasic(
  dayKey,
  changedFixtures = []
) {
  let patched = 0;
  let skipped = 0;

  for (const row of changedFixtures) {
    const id =
      row?.canonicalId ||
      row?.matchId;

    if (!id || !dayKey) {
      skipped++;
      continue;
    }

    const files = [
      resolveDataPath(
        "details",
        dayKey,
        `${id}.json`
      ),

      resolveDataPath(
        "deploy-snapshots",
        dayKey,
        "details",
        `${id}.json`
      )
    ];

    const uniqueFiles = [
      ...new Set(files)
    ];

    let existingFileCount = 0;
    let rowPatched = false;

    for (const file of uniqueFiles) {
      if (!fs.existsSync(file)) {
        continue;
      }

      existingFileCount++;

      let detail;

      try {
        detail = JSON.parse(
          fs.readFileSync(
            file,
            "utf8"
          )
        );
      } catch {
        continue;
      }

      if (!detail?.basic) {
        continue;
      }

      const sync = synchronizeDetailStatusState(
        detail,
        row
      );

      if (!sync.ok || !sync.changed) {
        continue;
      }

      try {
        fs.writeFileSync(
          file,
          JSON.stringify(
            detail,
            null,
            2
          ),
          "utf8"
        );

        patched++;
        rowPatched = true;
      } catch {
        // The caller reports skipped rows without
        // partially inventing a successful patch.
      }
    }

    if (
      existingFileCount === 0 ||
      !rowPatched
    ) {
      skipped++;
    }
  }

  return {
    patched,
    skipped,
    total: changedFixtures.length
  };
}

export function assertIntradayIsolationAdmission(options = {}) {
  if ("exactProviderConflictReport" in options || "exactProviderIsolation" in options) {
    throw new Error("EXACT_PROVIDER_ISOLATION_SNAPSHOT_HOLD");
  }
}

export function shouldDeferIntradayValueRecovery(options = {}) {
  return options.deferValueRecovery === true;
}

export async function runIntradaySnapshotRefresh(dayKey, options = {}) {
  const safeDayKey = normalizeText(dayKey);

  if (!isValidDayKey(safeDayKey)) {
    throw new Error(`invalid dayKey: ${dayKey}`);
  }

  // The ordinary snapshot path performs additional unisolated writers.
  // Until those consumers have a verified isolation contract, reject the
  // explicit isolation request BEFORE acquisition, refresh, details or DB I/O.
  // Do not silently drop the caller's report on a nested refresh.
  assertIntradayIsolationAdmission(options);

  const chunks = Number.isFinite(Number(options.chunks)) && Number(options.chunks) >= 0
    ? Math.floor(Number(options.chunks))
    : 6;
  const chunkSize = Number.isFinite(Number(options.chunkSize)) ? Number(options.chunkSize) : 12;
  const daysBack = Number.isFinite(Number(options.daysBack)) ? Number(options.daysBack) : 1;
  const daysForward = Number.isFinite(Number(options.daysForward)) ? Number(options.daysForward) : 14;
  const rebuildDetails = options.rebuildDetails !== false;

  const startedAt = new Date().toISOString();

  console.log("[intraday-snapshot-refresh] start", {
    dayKey: safeDayKey,
    chunks,
    chunkSize,
    daysBack,
    daysForward,
    rebuildDetails
  });

  const thisFile = fileURLToPath(import.meta.url);
  const jobsDir = path.dirname(thisFile);
  const acquisitionScript = path.join(jobsDir, "run-fixture-acquisition-chunk.js");

  if (chunks > 0) {
    for (let i = 1; i <= chunks; i += 1) {
      console.log("[intraday-snapshot-refresh] acquisition-chunk:start", {
        dayKey: safeDayKey,
        chunk: i,
        chunks
      });

      runNodeScript(acquisitionScript, [
        safeDayKey,
        "--chunk-size",
        chunkSize,
        "--days-back",
        daysBack,
        "--days-forward",
        daysForward
      ]);
    }
  } else {
    console.log("[intraday-snapshot-refresh] acquisition-chunk:skipped", {
      dayKey: safeDayKey,
      reason: "chunks_zero_live_status_only"
    });
  }

  // Recover already persisted provider-backed rekeys even with chunks=0.
  // Run before status refresh so changedFixtures and runtime use the same IDs.
  const { recoverCanonicalPublishedIdentity } = await import("./plan-canonical-published-identity-recovery.mjs");
  const identityRecovery = recoverCanonicalPublishedIdentity({
    dayKey: safeDayKey,
    canonicalDir: resolveDataPath("canonical-fixtures", safeDayKey),
    snapshotFile: resolveDataPath("deploy-snapshots", safeDayKey, "fixtures.json")
  });
  console.log("[intraday-snapshot-refresh] published-identity-recovery:done", {
    dayKey: safeDayKey, ...identityRecovery
  });

  console.log("[intraday-snapshot-refresh] live-status-refresh:start", { dayKey: safeDayKey });
  const { runLiveStatusRefreshDay } = await import("./run-live-status-refresh-day.js");
  // appendNewFixtures: the status fetch already carries the league's full
  // day slate — same-day rows canonical lacks (late-added fixtures) join here
  // instead of waiting for the nightly full pass. Canonical truth keeps those
  // rows immediately; status-only publication below defers them until a full
  // detail-ready build can publish them without violating fixture/detail parity.
  const liveStats = await runLiveStatusRefreshDay(safeDayKey, { appendNewFixtures: true });
  console.log("[intraday-snapshot-refresh] live-status-refresh:done", {
    dayKey: safeDayKey,
    changedRows: liveStats.changedRows,
    appendedRows: liveStats.appendedRows ?? 0,
    changedFixtures: liveStats.changedFixtures?.length ?? 0
  });

  // Patch details.basic for every match that changed status this cycle.
  // This is the targeted fix for the SECOND_HALF vs FT inconsistency — we
  // update only the mutable status fields without a full details rebuild.
  const patchStats = patchDetailsBasic(safeDayKey, liveStats.changedFixtures ?? []);
  console.log("[intraday-snapshot-refresh] patch-details-basic:done", {
    dayKey: safeDayKey,
    ...patchStats
  });

  console.log("[intraday-snapshot-refresh] sync-canonical-fixtures:start", { dayKey: safeDayKey });
  const sync = syncCanonicalFixturesToJsonDbDay(safeDayKey, { write: true });
  console.log("[intraday-snapshot-refresh] sync-canonical-fixtures:done", {
    dayKey: safeDayKey,
    rawRows: sync.rawRows,
    acceptedRows: sync.acceptedRows,
    skippedRows: sync.skippedRows,
    written: sync.written
  });

  console.log("[intraday-snapshot-refresh] rebuild-reconciled-fixtures:start", {
    dayKey: safeDayKey
  });

  const reconciliation = await rebuildReconciledFixturesDay(safeDayKey, {
    write: true,
    env: process.env
  });

  console.log("[intraday-snapshot-refresh] rebuild-reconciled-fixtures:done", {
    dayKey: safeDayKey,
    canonicalRows: reconciliation.canonicalRows,
    reconciledRows: reconciliation.reconciledRows,
    inserted: reconciliation.inserted,
    updated: reconciliation.updated,
    unchanged: reconciliation.unchanged,
    skipped: reconciliation.skipped,
    rowsWithOperationalState: reconciliation.rowsWithOperationalState,
    rowsWithDisplayFlags: reconciliation.rowsWithDisplayFlags,
    rowsWithHealth: reconciliation.rowsWithHealth,
    rowsWithSources: reconciliation.rowsWithSources,
    rowsWithReconcileMeta: reconciliation.rowsWithReconcileMeta,
    completeCoverage: reconciliation.completeCoverage
  });

  // Validate the existing published universe before selecting the full
  // detail-ready export for current-day additions. Historical status-only
  // refresh retains its existing lock.
  const publishableStatusRows =
    fixturesForSnapshotDay(
      safeDayKey
    ).fixtures;

  const previousSnapshot =
    publishedSnapshotState(
      safeDayKey
    );

  const priorPruneLedger =
    preservedIntradayPruneLedger({
      dayKey:
        safeDayKey,
      manifest:
        previousSnapshot
          .publishedManifest,
      publishedFixtures:
        previousSnapshot
          .publishedFixtures,
      publishedDetailIds:
        previousSnapshot
          .publishedDetailIds
    });

  /*
   * Canonical status refresh may strictly prove that a row previously
   * published for this day actually belongs to another provider-authoritative
   * day. Only that exact evidence may shrink the status-only publication lock.
   */
  const authoritativelyRemovedFixtureIds =
    [...new Set([...collectAuthoritativeWrongDayPublishedFixtureIds({
      dayKey:
        safeDayKey,
      publishedFixtures:
        previousSnapshot.publishedFixtures,
      canonicalLeaguePayloads:
        canonicalLeaguePayloadsForDay(
          safeDayKey
        )
    }), ...collectMergedPublishedFixtureIds({
      dayKey: safeDayKey,
      publishedFixtures: previousSnapshot.publishedFixtures,
      currentFixtures: publishableStatusRows,
      publishedDetailIds: previousSnapshot.publishedDetailIds
    })])].sort();

  const authoritativeRemovalLedger =
    [
      ...new Set([
        ...(
          priorPruneLedger
            .authoritativeFixtureIds ||
          []
        ),
        ...authoritativelyRemovedFixtureIds
      ])
    ].sort();

  const legacyPrunedFixtureIds =
    [
      ...new Set(
        priorPruneLedger
          .legacyFixtureIds ||
        []
      )
    ].sort();

  const publicationLock =
    resolveIntradayPublishedUniverse({
      publishedFixtures:
        previousSnapshot.publishedFixtures,
      currentFixtures:
        publishableStatusRows,
      publishedDetailIds:
        previousSnapshot.publishedDetailIds,
      authoritativelyRemovedFixtureIds
    });

  const bootstrapPublication =
    canBootstrapIntradayPublication(previousSnapshot, publicationLock);

  if (bootstrapPublication) {
    console.log("[intraday-snapshot-refresh] publication-universe:bootstrap", {
      dayKey: safeDayKey,
      currentFixtures: publicationLock.currentFixtureCount,
      reason: "first_daily_publication_requires_full_detail_export"
    });
  }

  if (!publicationLock.ok && !bootstrapPublication) {
    throw new Error(
      `intraday_status_only_publication_universe_invalid:${safeDayKey}:${publicationLock.reason || "unknown"}` +
      `:missingCurrent=${publicationLock.missingCurrentFixtureIds.join(",")}` +
      `:authorizedWrongDay=${publicationLock.authoritativelyRemovedFixtureIds.join(",")}` +
      `:unauthorizedMissingCurrent=${publicationLock.unauthorizedMissingCurrentFixtureIds.join(",")}` +
      `:missingDetails=${publicationLock.missingPublishedDetailIds.join(",")}`
    );
  }

  const expandPublication = shouldExpandIntradayPublication({
    dayKey: safeDayKey, todayDayKey: athensDayKey(), publicationLock
  });
  const fullPublication = bootstrapPublication || expandPublication;
  if (expandPublication) console.log("[intraday-snapshot-refresh] publication-universe:detail-ready-expansion", {
    dayKey: safeDayKey, deferredFixtureIds: publicationLock.deferredFixtureIds
  });

  const allowedFixtureIdSet =
    new Set(fullPublication
      ? publishableStatusRows.map(intradayPublicationFixtureId)
      : publicationLock.allowedFixtureIds);

  const lockedPublishableStatusRows =
    publishableStatusRows.filter(row =>
      allowedFixtureIdSet.has(
        intradayPublicationFixtureId(row)
      )
    );

  console.log(
    "[intraday-snapshot-refresh] publication-universe:locked",
    {
      dayKey: safeDayKey,
      currentFixtures:
        publicationLock.currentFixtureCount,
      publishedFixtures:
        publicationLock.publishedFixtureCount,
      allowedFixtures:
        publicationLock.allowedFixtureCount,
      authoritativelyRemovedFixtures:
        publicationLock.authoritativelyRemovedFixtureIds.length,
      authoritativelyRemovedFixtureIds:
        publicationLock.authoritativelyRemovedFixtureIds,
      unauthorizedMissingCurrentFixtures:
        publicationLock.unauthorizedMissingCurrentFixtureIds.length,
      unauthorizedMissingCurrentFixtureIds:
        publicationLock.unauthorizedMissingCurrentFixtureIds,
      deferredFixtures:
        publicationLock.deferredFixtureIds.length,
      deferredFixtureIds:
        publicationLock.deferredFixtureIds
    }
  );

  const authoritativePatchStats =
    patchDetailsBasic(
      safeDayKey,
      lockedPublishableStatusRows
    );

  console.log(
    "[intraday-snapshot-refresh] patch-details-basic-publishable-fixtures:done",
    {
      dayKey: safeDayKey,
      publishableRows: lockedPublishableStatusRows.length,
      ...authoritativePatchStats
    }
  );

  const value = {
    ok: true,
    skipped: true,
    reason: "intraday_status_only_uses_existing_value_file"
  };
  console.log("[intraday-snapshot-refresh] value:skipped", {
    dayKey: safeDayKey,
    reason: value.reason
  });

  const details = {
    ok: true,
    skipped: true,
    reason: fullPublication ? "exporter_backfills_missing_details" : "intraday_status_only_preserves_existing_snapshot_details"
  };
  console.log("[intraday-snapshot-refresh] details:skipped", {
    dayKey: safeDayKey,
    reason: details.reason
  });

  // Value picks: NOT touched intraday. Value is pure-stats and built once per day
  // by buildValueDay in the daily cycle (odds↔value firewall — odds never enter
  // value, not even as a transport artifact). The export below uses
  // preserveValue:true, so the frozen daily value.json is carried through
  // unchanged. The old intraday deriveValueFromOdds call was REMOVED.

  const discoveryRecovery = await recoverIntradayDiscoveryDay(safeDayKey);
  console.log("[intraday-snapshot-refresh] discovery-recovery:done", {dayKey:safeDayKey,...discoveryRecovery});
  const coverageReadiness = refreshIntradayCoverageReadiness(safeDayKey);
  console.log("[intraday-snapshot-refresh] coverage-readiness:done", { dayKey: safeDayKey, changed: coverageReadiness.changed });

  console.log("[intraday-snapshot-refresh] export-snapshot:start", { dayKey: safeDayKey });
  let snapshot = await exportDeploySnapshotDay(
    safeDayKey,
    {
      preserveDetails: true,
      preserveValue: true,
      publicationMode:
        fullPublication ? "full_current_universe" : "intraday_status_only",
      fixtureIdAllowlist:
        fullPublication ? undefined : publicationLock.allowedFixtureIds,
      authoritativelyRemovedFixtureIds:
        authoritativeRemovalLedger,
      legacyPrunedFixtureIds,
      buildMissingDetails: fullPublication,
      failOnMissingDetails: true
    }
  );
  // The workflow owns the later recovery stage when explicitly requested.
  // Leave the previous recovery evidence untouched until actual recovery runs.
  if (shouldDeferIntradayValueRecovery(options)) {
    console.log("[intraday-snapshot-refresh] value-data-recovery:deferred", {
      dayKey: safeDayKey, reason: "independent_workflow_recovery_stage"
    });
  } else {
    let dataRecovery;
    try {
      const { recoverValueDataDay } = await import("./recover-value-data-day.js");
      dataRecovery = await recoverValueDataDay(safeDayKey, { apply: process.env.VALUE_DATA_RECOVERY_APPLY === "true" });
      if (dataRecovery.mutation) {
        snapshot = await exportDeploySnapshotDay(safeDayKey, {
          preserveDetails: true, preserveValue: true, publicationMode: fullPublication ? "full_current_universe" : "intraday_status_only",
          fixtureIdAllowlist: fullPublication ? undefined : publicationLock.allowedFixtureIds,
          authoritativelyRemovedFixtureIds: authoritativeRemovalLedger,
          legacyPrunedFixtureIds, buildMissingDetails: fullPublication, failOnMissingDetails: true
        });
      }
    } catch (error) {
      // The repair rolls back its own writes. Preserve the independently harvested
      // LIVE/FT checkpoint; the downstream foundation gate remains authoritative.
      dataRecovery = { status: "FAILED", reason: error.message, rolledBack: !dataRecovery, recoveryApplied: Boolean(dataRecovery?.mutation) };
    }
    fs.writeFileSync(resolveDataPath("deploy-snapshots", safeDayKey, "value-data-recovery.json"), JSON.stringify(dataRecovery, null, 2) + "\n");
    console.log("[intraday-snapshot-refresh] value-data-recovery:done", { status: dataRecovery.status, mutation: dataRecovery.mutation });
  }

  console.log("[intraday-snapshot-refresh] export-snapshot:done", {
    dayKey: safeDayKey,
    hash: snapshot?.hash,
    manifest: snapshot?.manifest,
    fixtures: snapshot?.fixtures,
    value: snapshot?.value,
    detailsDir: snapshot?.detailsDir,
    deferredFixtures:
      publicationLock.deferredFixtureIds.length
  });

  // Invariant check after snapshot
  try {
    const invariant = await runSnapshotInvariantCheck(safeDayKey);
    console.log("[intraday-snapshot-refresh] invariant-check:done", {
      blocked: invariant.blocked?.length ?? 0,
      autoFixed: invariant.autoFixed?.length ?? 0,
      valueSafe: invariant.valueSafe
    });
  } catch (e) {
    console.error("[intraday-snapshot-refresh] invariant-check:error", e?.message);
  }

  // Freshness + build reports MUST describe THIS final manifest. The intraday
  // re-export moved manifest.generatedAt forward; without re-running these two
  // the committed freshness-report.json / build-reports/<day>.json keep pointing
  // at the earlier daily-cycle manifest (audit 2026-07-07: manifest 18:15Z but
  // both reports 15:05Z). Re-run and stage them here — after the export AND the
  // invariant above — so every re-export is self-consistent. Report-only; a
  // failure here must never abort the refresh.
  try {
    const freshness = verifyArtifactFreshnessDay(safeDayKey);
    const snapshotDir = resolveDataPath("deploy-snapshots", safeDayKey);
    if (fs.existsSync(snapshotDir)) {
      fs.writeFileSync(
        path.join(snapshotDir, "freshness-report.json"),
        JSON.stringify(freshness, null, 2) + "\n"
      );
    }

    const dayReport = buildDayReport(safeDayKey);
    const buildReportsDir = resolveDataPath("build-reports");
    ensureDir(buildReportsDir);
    fs.writeFileSync(
      path.join(buildReportsDir, `${safeDayKey}.json`),
      JSON.stringify(dayReport, null, 2) + "\n"
    );

    console.log("[intraday-snapshot-refresh] reports-refresh:done", {
      dayKey: safeDayKey,
      freshnessOk: freshness.ok,
      manifestGeneratedAt: freshness.manifestGeneratedAt,
      clean: dayReport.clean,
      cleanStrict: dayReport.cleanStrict
    });
  } catch (e) {
    console.error("[intraday-snapshot-refresh] reports-refresh:error", e?.message);
  }

  return {
    ok: true,
    dayKey: safeDayKey,
    startedAt,
    finishedAt: new Date().toISOString(),
    sync,
    publicationUniverse: {
      publishedFixtureCount:
        publicationLock.publishedFixtureCount,
      currentFixtureCount:
        publicationLock.currentFixtureCount,
      allowedFixtureCount:
        publicationLock.allowedFixtureCount,
      authoritativelyRemovedFixtureIds:
        publicationLock.authoritativelyRemovedFixtureIds,
      unauthorizedMissingCurrentFixtureIds:
        publicationLock.unauthorizedMissingCurrentFixtureIds,
      deferredFixtureIds:
        publicationLock.deferredFixtureIds
    },
    value: {
      ok: value?.ok,
      count: value?.count,
      picks: Array.isArray(value?.picks) ? value.picks.length : null
    },
    details: {
      ok: details?.ok,
      built: details?.built,
      skipped: details?.skipped,
      fixtureSource: details?.fixtureSource
    },
    snapshot
  };
}

const isCli = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isCli) {
  const options = parseArgs(process.argv.slice(2));

  runIntradaySnapshotRefresh(options.dayKey, options)
    .then(result => {
      console.log("[intraday-snapshot-refresh] cli:done", JSON.stringify({
        ok: result.ok,
        dayKey: result.dayKey,
        snapshotHash: result.snapshot?.hash,
        snapshotManifest: result.snapshot?.manifest
      }, null, 2));
    })
    .catch(err => {
      console.error("[intraday-snapshot-refresh] cli:fatal", err);
      process.exit(1);
    });
}
