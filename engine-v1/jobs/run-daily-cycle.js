import fs from "fs";
import path from "path";
import { spawnSync } from "node:child_process";
import { runBoundedNodeJob } from "./daily-cycle-bounded-node-job.js";
import { athensDayKey, shiftDay } from "../core/daykey.js";
import { discoverWindow } from "./discover-window.js";
import { discoverProviderCompetitionsDay } from "./discover-provider-competitions-day.js";
import { discoverActiveLeagues } from "./discover-active-leagues.js";
import { monitorActiveLeagues } from "./monitor-active-leagues.js";
import { finalizeDayIfSafe } from "./finalize-day.js";
import {
  appendFinalizedDayToHistory,
  buildHistoryDayFromTruth,
  persistVerifiedHistoryBuild
} from "./append-finalized-day-to-history.js";
import {
  shouldRefreshVerifiedFinalTruth,
  summarizeHistoryTruthParity
} from "../core/history-truth-convergence.js";
import { applyCrossDayVerifiedFinalSupersessionWindow } from "./apply-cross-day-verified-final-supersession.js";
import { buildHistoryReport } from "./build-history-report.js";
import { runGlobalHistoryCoverageDay } from './run-global-history-coverage-day.js';
import { auditGlobalHistoryCoverage } from './audit-global-history-coverage.js';
import { applyResultsTruthToCanonicalDay } from "./apply-results-truth-to-canonical-day.js";
import { promoteVerifiedFinalTruthToCanonicalDay } from "./promote-verified-final-truth-to-canonical-day.js";
import {
  rebuildIndexesForSeason,
  collectIndexRebuildTargets,
  ensureHistoryIndexFoundationForDay,
  resolveSeasonFromDay
} from "./rebuild-indexes-for-season.js";
import { buildDetailsDay } from "./build-details-day.js";
import { exportFixturesSnapshotDay } from "./export-fixtures-snapshot-day.js";
import { buildStandingsDay } from "./build-standings-day.js";
import { buildMatchdayAxis } from "./build-matchday-axis.js";
import { refreshStandingsFromFlashscore } from "./refresh-standings-from-flashscore.js";
import { buildMatchdayLedger } from "./build-matchday-ledger.js";
import { buildTeamNewsDay } from "./build-team-news-day.js";
import { buildPlayerUsageWorksetDay } from "./build-player-usage-workset-day.js";
import { buildPlayerUsageDeterministicCandidatesDay } from "./build-player-usage-deterministic-candidates-day.js";
import { buildPlayerUsageAiCandidateReviewDay } from "./build-player-usage-ai-candidate-review-day.js";
import { promotePlayerUsageAiCandidatesDay } from "./promote-player-usage-ai-candidates-day.js";
import { applyPlayerUsageSeedsDay } from "./apply-player-usage-seeds-day.js";
import { validatePlayerUsageManualResultsDay } from "./validate-player-usage-manual-results-day.js";
import { buildPlayerUsageManualDraftsDay } from "./build-player-usage-manual-drafts-day.js";
import { buildPlayerUsageResearchTasksDay } from "./build-player-usage-research-tasks-day.js";
import { runPlayerUsageResearchTasksDay } from "./run-player-usage-research-tasks-day.js";
import { importPlayerUsageManualResultsDay } from "./import-player-usage-manual-results-day.js";
import { applyTeamGeoSeedsDay } from "./apply-team-geo-seeds-day.js";
import { buildTeamGeoDay } from "./build-team-geo-day.js";
import { buildTeamNewsWorksetDay } from "./build-team-news-workset-day.js";
import { buildTeamNewsResearchTasksDay } from "./build-team-news-research-tasks-day.js";
import { runTeamNewsResearchTasksDay } from "./run-team-news-research-tasks-day.js";
import { buildTeamNewsResearchReviewDay } from "./build-team-news-research-review-day.js";
import { buildTeamNewsSourceCoverageReportDay } from "./build-team-news-source-coverage-report-day.js";
import { normalizeTeamNewsSourceCoverageReportDay } from "./normalize-team-news-source-coverage-report-day.js";
import { buildTeamNewsSourceEnrichmentTasksDay } from "./build-team-news-source-enrichment-tasks-day.js";
import { applyTeamNewsSeedsDay } from "./apply-team-news-seeds-day.js";
import { validateTeamNewsSeedsDay } from "./validate-team-news-seeds-day.js";
import { acquireTeamNewsTransfermarktDay } from "./acquire-team-news-transfermarkt-day.js";
import { buildValueDay } from "../core/build-value-day.js";
import { checkpointDailyPlanA } from "../value/daily-plan-a-checkpoint.js";
import { buildValueCoverageReportDay } from "./build-value-coverage-report-day.js";
import { exportDeploySnapshotDay } from "./export-deploy-snapshot-day.js";
import { deriveValueFromOdds } from "./derive-value-from-odds.js";
import { runSnapshotInvariantCheck } from "./run-snapshot-invariant-check.js";
import { buildLeagueGapReportDay } from "./build-league-gap-report-day.js";
import { recoverBrokenLeaguesDay } from "./recover-broken-leagues-day.js";
import { fetchMultiBookmakerOdds, prefetchUpcomingOdds } from "./fetch-multi-bookmaker-odds.js";
import { fetchOddsApiIoDay, createOddsApiIoBudget } from "./fetch-oddsapiio-odds.js";
import { syncCanonicalFixturesToJsonDbDay } from "./sync-canonical-fixtures-to-json-db-day.js";
import { runLiveStatusRefreshDay } from "./run-live-status-refresh-day.js";
import { promoteAuthoritativeTerminalOverlaysDay } from "./promote-authoritative-terminal-overlays-day.js";
import { auditFinalizationReadinessDay } from "./audit-finalization-readiness-day.js";
import { resolveDataPath } from "../storage/data-root.js";
import { rebuildH2HFoundationFromCurrentHistory } from "./rebuild-h2h-foundation-from-current-history.js";
import {
  validateH2HFoundationSync,
  validateHistoryIndexFoundationSync,
  validateModelPriorsFoundationSync
} from "../core/derived-history-foundation.js";
import { auditStandingsFoundation } from "./audit-standings-foundation.js";
import { buildCurrentSeasonIndexes } from "./build-current-season-indexes.js";
import { buildModelPriors } from "./build-model-priors.js";

export function ensureH2HFoundationBeforeDetails({
  validate = validateH2HFoundationSync,
  rebuild = rebuildH2HFoundationFromCurrentHistory,
} = {}) {
  const before = validate();
  if (before?.ok === true) {
    return {
      ok: true,
      rebuilt: false,
      previousReason: null,
      validation: before,
    };
  }

  const rebuilt = rebuild();
  const validation = rebuilt?.validation || validate();
  if (rebuilt?.ok !== true || validation?.ok !== true) {
    const error = new Error("details_h2h_foundation_not_ready");
    error.code = "DETAILS_H2H_FOUNDATION_NOT_READY";
    error.details = { previous: before, rebuilt, validation };
    throw error;
  }

  return {
    ok: true,
    rebuilt: true,
    previousReason: before?.reason || null,
    artifactCount: rebuilt?.artifactCount ?? 0,
    foundationFingerprint:
      rebuilt?.foundation?.foundationFingerprint ||
      validation?.artifact?.foundationFingerprint ||
      null,
    validation,
  };
}

function readJsonIfExists(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    return {
      ok: false,
      error: error?.message || String(error),
      filePath
    };
  }
}

function writeJsonFile(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), "utf8");
}

function writeBlockedValueFile(dayKey, reason, readinessSummary) {
  const file = resolveDataPath(`value/${dayKey}.json`);
  const payload = {
    date: dayKey,
    source: "daily-cycle-fixture-acquisition-v2-guard",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    count: 0,
    picks: [],
    blocked: true,
    reason,
    readinessSummary,
    guarantees: {
      fixtureAcquisitionV2Gate: true,
      espnOnlyIsUnsafeForValue: true,
      noValueFromUnverifiedFixtures: true
    }
  };

  writeJsonFile(file, payload);
  return { file, payload };
}

function fixtureAcquisitionReadyForValue(report) {
  const summary = report?.summary || {};
  return Boolean(report?.ok) &&
    Number(summary.blockedRows || 0) === 0 &&
    Number(summary.unsafeRows || 0) === 0;
}

function compactFixtureAcquisitionReadiness(report) {
  const summary = report?.summary || {};
  return {
    ok: Boolean(report?.ok),
    stage: report?.stage || null,
    dayKey: report?.dayKey || null,
    declaredLeagueCount: Number(summary.declaredLeagueCount || 0),
    canonicalLeagueCount: Number(summary.canonicalLeagueCount || 0),
    canonicalFixtureRows: Number(summary.canonicalFixtureRows || 0),
    readyRows: Number(summary.readyRows || 0),
    unsafeRows: Number(summary.unsafeRows || 0),
    blockedRows: Number(summary.blockedRows || 0),
    p0Rows: Number(summary.p0Rows || 0),
    p1Rows: Number(summary.p1Rows || 0),
    missingCanonicalFixtures: Number(summary.missingCanonicalFixtures || 0),
    espnOnlyCanonicalFixtures: Number(summary.espnOnlyCanonicalFixtures || 0),
    missingNonEspnProviderCapability: Number(summary.missingNonEspnProviderCapability || 0),
    guarantees: report?.guarantees || null
  };
}

function runDailyCycleNodeJob(args, label) {
  const startedAt = Date.now();
  console.log("[daily-cycle] node-job:start", { label, script: args[0] });
  const result = spawnSync(globalThis.process.execPath, args, {
    cwd: globalThis.process.cwd(),
    stdio: "inherit",
    windowsHide: true
  });

  const elapsedMs = Date.now() - startedAt;
  if (result.error || result.signal || result.status !== 0) {
    const error = result.error?.message ||
      (result.signal ? `signal ${result.signal}` : `exit code ${result.status}`);
    console.warn("[daily-cycle] node-job:failed", {
      label, elapsedMs, status: result.status, signal: result.signal, error
    });
    return { status: result.status, error };
  }

  console.log("[daily-cycle] node-job:done", { label, elapsedMs, status: result.status });
  return result;
}

async function refreshVerifiedFinalTruthAllFixtures(dayKey, label, offsetDays = 0) {
  const offsets = [...new Set([offsetDays - 1, offsetDays, offsetDays + 1])];
  const offsetsArg = `--offsets=${offsets.join(",")}`;
  return runBoundedNodeJob([
    "./engine-v1/jobs/export-verified-final-results-day.js",
    `--date=${dayKey}`,
    "--write",
    "--all-fixtures",
    offsetsArg
  ], `${label}-verified-final-results-all-fixtures`);
}

// Value settlement chain for one day: verified final results for Plan A,
// Plan A2, Plan B and Plan B2 when their artifacts exist, followed by the
// four-plan comparison. Settlement only —
// the frozen scoring never runs here, only the WIN/LOSS result field updates.
//
// offsetDays: export-verified-final-results-day.js re-verifies against a LIVE
// Flashscore refetch keyed to `offsets` — 0 means "today" in REAL wall-clock
// time, unrelated to settleDayKey. The CLI default is [0], which is only
// correct when settleDayKey IS today (the intraday same-day calls). Calling
// it for a PAST day (finalizeDayKey, or the history catch-up days) with no
// offset silently searches today's feed for yesterday's teams and always
// returns "no_exact_flashscore_match" — canonical can carry the FT (via the
// separate league-memory truth-sweep) while this exporter's own final-results
// artifact — the one build-value-plan-comparison-day actually reads for
// settlement — never gets written (caught 2026-07-07: Keflavik's canonical
// FT 1-1 landed but its pick stayed UNRESOLVED). A small window around the
// exact offset is safe because findFlashscoreMatch re-filters every
// candidate row by Athens day equality, so extra offsets can only add
// same-day-filtered candidates, never a wrong-day match.
function* resettleValueJobs(settleDayKey, label, offsetDays = 0) {
  const offsets = [...new Set([offsetDays - 1, offsetDays, offsetDays + 1])];
  const offsetsArg = `--offsets=${offsets.join(",")}`;

  // Cross-source verified FT truth for the WHOLE fixture universe, not just
  // value picks: strengthens the FT-confirmation layer for every match
  // ([[stuck-live-ft-transition]]) without touching value settlement, which
  // stays strictly picks-scoped in the calls below. Runs first so the picks'
  // final-results are already present when settlement reads them.
  yield [ [
    "./engine-v1/jobs/export-verified-final-results-day.js",
    `--date=${settleDayKey}`,
    "--write",
    "--all-fixtures",
    offsetsArg
  ], `${label}-verified-final-results-all-fixtures` ];

  yield [ [
    "./engine-v1/jobs/export-verified-final-results-day.js",
    `--date=${settleDayKey}`,
    "--write",
    offsetsArg
  ], `${label}-verified-final-results-plan-a` ];

  const observationPlans = [
    ["plan-a2.json", "plan-a2"],
    ["plan-b.json", "plan-b"],
    ["plan-b2.json", "plan-b2"]
  ];

  for (const [fileName, planLabel] of observationPlans) {
    const planPath = resolveDataPath(
      "value-plans",
      settleDayKey,
      fileName
    );

    if (!fs.existsSync(planPath)) {
      continue;
    }

    yield [ [
      "./engine-v1/jobs/export-verified-final-results-day.js",
      `--date=${settleDayKey}`,
      "--write",
      offsetsArg,
      `--value-path=data/value-plans/${settleDayKey}/${fileName}`
    ], `${label}-verified-final-results-${planLabel}` ];
  }

  yield [ [
    "./engine-v1/jobs/build-value-plan-comparison-day.js",
    `--date=${settleDayKey}`,
    "--write"
  ], `${label}-value-plan-comparison` ];
}

// Preserve the existing synchronous exported API for other callers.
export function resettleValueDay(settleDayKey, label, offsetDays = 0) {
  for (const [args, jobLabel] of resettleValueJobs(settleDayKey, label, offsetDays)) {
    const result = runDailyCycleNodeJob(args, jobLabel);
    if (result.status !== 0 || result.error) throw new Error("resettle_job_failed:" + jobLabel + ":" + result.error);
  }
}

async function resettleValueDayBounded(settleDayKey, label, offsetDays = 0) {
  for (const [args, jobLabel] of resettleValueJobs(settleDayKey, label, offsetDays)) {
    const result = await runBoundedNodeJob(args, jobLabel);
    if (result.status !== 0 || result.error) throw new Error("resettle_job_failed:" + jobLabel + ":" + result.error);
  }
}

// Unresolved pick count across all plans in a day's committed comparison.
// null = no comparison artifact exists yet (distinct from 0 = all settled).
export function countUnresolvedComparisonPicks(checkDayKey) {
  try {
    const file = resolveDataPath("value-comparison", `${checkDayKey}.json`);
    if (!fs.existsSync(file)) return null;
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    let unresolved = 0;
    for (const plan of Object.values(data?.plans || {})) {
      unresolved += Number(plan?.summary?.unresolved || 0);
    }
    return unresolved;
  } catch {
    return null;
  }
}
function normalizePositiveIntegerOption(value, fallback) {
  if (value === Infinity) return Infinity;

  const n = Number(value);

  if (!Number.isFinite(n) || n <= 0) {
    return fallback;
  }

  return Math.floor(n);
}

function readCurrentDayFixtureCount(dayKey) {
  try {
    const file = resolveDataPath("fixtures.json");
    if (!fs.existsSync(file)) return 0;

    const payload = JSON.parse(fs.readFileSync(file, "utf8"));
    const fixtures = Array.isArray(payload?.fixtures) ? payload.fixtures : [];

    return fixtures.filter(row => String(row?.dayKey || "") === String(dayKey)).length;
  } catch {
    return 0;
  }
}

function countCanonicalFixtureRowsForDay(dayKey) {
  const dir = resolveDataPath("canonical-fixtures", dayKey);

  if (!fs.existsSync(dir)) return 0;

  let total = 0;

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;

    try {
      const file = resolveDataPath("canonical-fixtures", dayKey, entry.name);
      const payload = JSON.parse(fs.readFileSync(file, "utf8"));
      const rows = Array.isArray(payload)
        ? payload
        : Array.isArray(payload?.fixtures)
          ? payload.fixtures
          : Array.isArray(payload?.matches)
            ? payload.matches
            : Array.isArray(payload?.rows)
              ? payload.rows
              : [];

      total += rows.length;
    } catch {
      // Keep the daily gate conservative: unreadable canonical fixture files are ignored.
    }
  }

  return total;
}

function readCanonicalCoverageForDay(dayKey) {
  try {
    const file = resolveDataPath("coverage-reports", `${dayKey}.json`);

    if (fs.existsSync(file)) {
      const payload = JSON.parse(fs.readFileSync(file, "utf8"));
      const coverage = payload?.coverage || null;
      const fixtures = Number(coverage?.fixtures || 0);
      const leagues = Number(coverage?.leagues || 0);

      if (payload?.ok && fixtures > 0) {
        return {
          fixtures,
          leagues,
          source: "coverage_report",
          reportType: payload?.type || null,
          startedAt: payload?.startedAt || null,
          generatedAt: payload?.generatedAt || null,
          cursorComplete: Boolean(payload?.cursorComplete),
          nextCursor: payload?.nextCursor ?? null,
          leagueSeedCount: payload?.leagueSeedCount ?? null
        };
      }
    }

    const canonicalFixtureRows = countCanonicalFixtureRowsForDay(dayKey);

    if (canonicalFixtureRows > 0) {
      return {
        fixtures: canonicalFixtureRows,
        leagues: 0,
        source: "canonical_fixtures",
        reportType: "canonical_fixture_files",
        startedAt: null,
        generatedAt: null,
        cursorComplete: null,
        nextCursor: null,
        leagueSeedCount: null
      };
    }

    return null;
  } catch {
    return null;
  }
}
function resolveMinTargetFixtures({ staticMinTargetFixtures, canonicalCoverage }) {
  if (!canonicalCoverage?.fixtures) {
    return {
      minTargetFixtures: staticMinTargetFixtures,
      source: "static"
    };
  }

  const canonicalFixtures = Number(canonicalCoverage.fixtures || 0);
  // The 95% floor guards high-volume days against incomplete acquisition. On
  // low-volume days (summer, few active leagues — e.g. 15 fixtures) a couple of
  // dropped fixtures is a big %, so blend in an absolute grace of 3:
  // min(95% floor, canonical-3). Large days keep 95%; small days tolerate a few
  // dropped fixtures instead of blocking the whole day (and its value/health).
  const canonicalFloor = Math.max(
    1,
    Math.min(Math.floor(canonicalFixtures * 0.95), canonicalFixtures - 3)
  );

  return {
    minTargetFixtures: Math.min(staticMinTargetFixtures, canonicalFloor),
    source: "canonical_coverage"
  };
}

function getTargetIngestResult(discoveryWindow, dayKey) {
  const rows = Array.isArray(discoveryWindow?.results) ? discoveryWindow.results : [];
  return rows.find(row => String(row?.dayKey || "") === String(dayKey))?.ingest || null;
}

function buildTopWrongDayLeagues(ingest) {
  const byLeague = ingest?.byLeague || {};

  return Object.entries(byLeague)
    .map(([slug, row]) => ({
      slug,
      rawEvents: Number(row?.rawEvents || 0),
      normalized: Number(row?.normalized || 0),
      skippedWrongDay: Number(row?.skippedWrongDay || 0),
      inserted: Number(row?.inserted || 0),
      updated: Number(row?.updated || 0),
      unchanged: Number(row?.unchanged || 0)
    }))
    .filter(row => row.skippedWrongDay > 0 || row.normalized > 0 || row.rawEvents > 0)
    .sort((a, b) => b.skippedWrongDay - a.skippedWrongDay)
    .slice(0, 25);
}
function assertDailyIngestIsUsable({ dayKey, discoveryWindow }) {
  const ingest = getTargetIngestResult(discoveryWindow, dayKey);

  if (!ingest) {
    throw new Error(`daily_ingest_quality_failed: missing target-day ingest result for ${dayKey}`);
  }

  const rawEvents = Number(ingest.rawEvents || 0);
  const normalized = Number(ingest.normalized || 0);
  const inserted = Number(ingest.inserted || 0);
  const updated = Number(ingest.updated || 0);
  const unchanged = Number(ingest.unchanged || 0);
  const skippedWrongDay = Number(ingest.skippedWrongDay || 0);
  const skippedNull = Number(ingest.skippedNull || 0);
  const fixtureCount = readCurrentDayFixtureCount(dayKey);
  const canonicalCoverage = readCanonicalCoverageForDay(dayKey);

  const keptByIngest = inserted + updated + unchanged;
  const wrongDayRatio = normalized > 0 ? skippedWrongDay / normalized : 0;
  const keptRatioFromRaw = rawEvents > 0 ? keptByIngest / rawEvents : 1;

  const minRawForGate = Number(process.env.DAILY_INGEST_MIN_RAW_FOR_GATE || 50);
  const maxWrongDayRatio = Number(process.env.DAILY_INGEST_MAX_WRONG_DAY_RATIO || 0.4);
  const minKeptRatioFromRaw = Number(process.env.DAILY_INGEST_MIN_KEPT_RATIO_FROM_RAW || 0.5);
  const staticMinTargetFixtures = Number(process.env.DAILY_INGEST_MIN_TARGET_FIXTURES || 45);
  const targetFixtureGate = resolveMinTargetFixtures({
    staticMinTargetFixtures,
    canonicalCoverage
  });
  const minTargetFixtures = targetFixtureGate.minTargetFixtures;

  const summary = {
    dayKey,
    rawEvents,
    normalized,
    inserted,
    updated,
    unchanged,
    keptByIngest,
    fixtureCount,
    canonicalCoverage,
    skippedWrongDay,
    skippedNull,
    wrongDayRatio: Number(wrongDayRatio.toFixed(3)),
    keptRatioFromRaw: Number(keptRatioFromRaw.toFixed(3)),
    minRawForGate,
    maxWrongDayRatio,
    minKeptRatioFromRaw,
    staticMinTargetFixtures,
    minTargetFixtures,
    minTargetFixtureSource: targetFixtureGate.source,
    topWrongDayLeagues: buildTopWrongDayLeagues(ingest)
  };

  console.log("[daily-cycle] ingest-quality", JSON.stringify(summary, null, 2));

  const hasCanonicalFixtureTarget = Number(canonicalCoverage?.fixtures || 0) > 0;

  // Cross-midnight builds (evening pre-build of tomorrow, early-morning
  // catch-up of today) legitimately see many neighboring-day events from
  // sources still keyed to the adjacent day; those are skipped, not written.
  // The ratio checks are only a corruption signal when the target day's
  // absolute coverage is short — real mis-keying starves fixtureCount and
  // still fails the target-fixture check below.
  const coverageSatisfied = hasCanonicalFixtureTarget && fixtureCount >= minTargetFixtures;

  if (rawEvents >= minRawForGate && wrongDayRatio > maxWrongDayRatio) {
    if (coverageSatisfied) {
      console.warn(
        `[daily-cycle] ingest-quality warning: wrong-day ratio ${summary.wrongDayRatio} above ${maxWrongDayRatio} but coverage target met (${fixtureCount}/${minTargetFixtures}); continuing`
      );
    } else {
      throw new Error(
        `daily_ingest_quality_failed: excessive wrong-day skips for ${dayKey}; summary=${JSON.stringify(summary)}`
      );
    }
  }

  if (rawEvents >= minRawForGate && keptRatioFromRaw < minKeptRatioFromRaw) {
    if (coverageSatisfied) {
      console.warn(
        `[daily-cycle] ingest-quality warning: kept/raw ratio ${summary.keptRatioFromRaw} below ${minKeptRatioFromRaw} but coverage target met (${fixtureCount}/${minTargetFixtures}); continuing`
      );
    } else {
      throw new Error(
        `daily_ingest_quality_failed: low kept/raw ratio for ${dayKey}; summary=${JSON.stringify(summary)}`
      );
    }
  }

  if (
    (hasCanonicalFixtureTarget && fixtureCount < minTargetFixtures) ||
    (!hasCanonicalFixtureTarget && fixtureCount > 0 && fixtureCount < minTargetFixtures)
  ) {
    throw new Error(
      `daily_ingest_quality_failed: low target fixture count for ${dayKey}; summary=${JSON.stringify(summary)}`
    );
  }

  return summary;
}

function readPositiveIntegerEnv(name, fallback) {
  const raw = globalThis.process?.env?.[name];

  if (raw == null || raw === "") {
    return fallback;
  }

  if (String(raw).toLowerCase() === "all" || String(raw).toLowerCase() === "infinity") {
    return Infinity;
  }

  return normalizePositiveIntegerOption(raw, fallback);
}

export async function runDailyCycle(options = {}) {
  const {
    dayKey = athensDayKey(),
    doFinalize = true,
    daysForward = 2,
    detailsRebuild = true,
    teamNewsMaxTeams = readPositiveIntegerEnv("TEAM_NEWS_MAX_TEAMS", Infinity),
    teamNewsResearchMaxTasks = readPositiveIntegerEnv("TEAM_NEWS_RESEARCH_MAX_TASKS", 24),
    playerUsageResearchMaxTasks = readPositiveIntegerEnv("PLAYER_USAGE_RESEARCH_MAX_TASKS", 24),
    playerUsageManualDraftLimit = readPositiveIntegerEnv("PLAYER_USAGE_MANUAL_DRAFT_LIMIT", 12)
  } = options;

  const normalizedTeamNewsMaxTeams = normalizePositiveIntegerOption(
    teamNewsMaxTeams,
    Infinity
  );

  const normalizedTeamNewsResearchMaxTasks = normalizePositiveIntegerOption(
    teamNewsResearchMaxTasks,
    24
  );

  const normalizedPlayerUsageResearchMaxTasks = normalizePositiveIntegerOption(
    playerUsageResearchMaxTasks,
    24
  );

  const normalizedPlayerUsageManualDraftLimit = normalizePositiveIntegerOption(
    playerUsageManualDraftLimit,
    12
  );

  const startedAt = Date.now();
  const finalizeDayKey = shiftDay(dayKey, -1);

  console.log("[daily-cycle] start", {
    dayKey,
    finalizeDayKey,
    doFinalize,
    daysForward,
    teamNewsMaxTeams: normalizedTeamNewsMaxTeams,
    teamNewsResearchMaxTasks: normalizedTeamNewsResearchMaxTasks,
    playerUsageResearchMaxTasks: normalizedPlayerUsageResearchMaxTasks,
    playerUsageManualDraftLimit: normalizedPlayerUsageManualDraftLimit
  });


  /*
   * Provider-wide competition discovery runs before recovery and canonical
   * synchronization. It observes the complete Flashscore fixture window,
   * records every provider competition identity and updates the persistent
   * provider registry. Candidate competitions remain non-publishable until
   * their canonical identity is verified.
   */
  console.log("[daily-cycle] provider-competition-discovery:start", {
    dayKey
  });

  const providerCompetitionDiscovery =
    await discoverProviderCompetitionsDay(dayKey, {
      write: true
    });

  console.log("[daily-cycle] provider-competition-discovery:done", {
    ok:
      providerCompetitionDiscovery?.ok,
    dayKey:
      providerCompetitionDiscovery?.dayKey,
    fixtureRowCount:
      providerCompetitionDiscovery
        ?.summary?.fixtureRowCount ?? 0,
    competitionCount:
      providerCompetitionDiscovery
        ?.summary?.competitionCount ?? 0,
    resolvedCompetitionCount:
      providerCompetitionDiscovery
        ?.summary?.resolvedCompetitionCount ?? 0,
    excludedCompetitionCount:
      providerCompetitionDiscovery
        ?.summary?.excludedCompetitionCount ?? 0,
    candidateCompetitionCount:
      providerCompetitionDiscovery
        ?.summary?.candidateCompetitionCount ?? 0
  });

  if (!providerCompetitionDiscovery?.ok) {
    throw new Error(
      "provider_competition_discovery_failed"
    );
  }

  // Self-heal: re-acquire leagues that have expected matches but zero canonical
  // fixtures (season-calendar false negatives / provider zero-events) BEFORE
  // anything downstream consumes fixtures, so recovered matches get standings,
  // details and value like any other. No human intervention required.
  try {
    const recovery = await recoverBrokenLeaguesDay(dayKey);
    console.log("[daily-cycle] broken-league-recovery:done", {
      dayKey,
      recovered: (recovery?.recovered || []).map(r => `${r.slug}(${r.fixtures})`),
      stillBroken: (recovery?.stillBroken || []).map(s => s.slug)
    });
  } catch (e) {
    console.error("[daily-cycle] broken-league-recovery:error", e?.message);
  }

  console.log("[daily-cycle] canonical-fixtures-sync:start", { dayKey });

  const canonicalFixturesSync = syncCanonicalFixturesToJsonDbDay(dayKey, {
    write: true
  });

  console.log("[daily-cycle] canonical-fixtures-sync:done", {
    ok: canonicalFixturesSync?.ok,
    dayKey: canonicalFixturesSync?.dayKey,
    fileCount: canonicalFixturesSync?.fileCount ?? 0,
    rawRows: canonicalFixturesSync?.rawRows ?? 0,
    acceptedRows: canonicalFixturesSync?.acceptedRows ?? 0,
    inserted: canonicalFixturesSync?.inserted ?? 0,
    updated: canonicalFixturesSync?.updated ?? 0,
    unchanged: canonicalFixturesSync?.unchanged ?? 0,
    skippedRows: canonicalFixturesSync?.skippedRows ?? 0
  });

  console.log("[daily-cycle] discover-active-leagues:start", { dayKey });
  const activeLeagues = await discoverActiveLeagues(dayKey);
  console.log("[daily-cycle] discover-active-leagues:done", {
    ok: activeLeagues?.ok,
    dayKey: activeLeagues?.dayKey,
    activeLeagueCount: activeLeagues?.activeLeagueCount ?? 0,
    totalMatches: activeLeagues?.totalMatches ?? 0
  });

  console.log("[daily-cycle] discoverWindow:start");
  const discoveryWindow = await discoverWindow({
    baseDay: dayKey,
    daysBack: 1,
    daysForward
  });
  console.log("[daily-cycle] discoverWindow:done");

  console.log("[daily-cycle] ingest-quality:start", { dayKey });
  const ingestQuality = assertDailyIngestIsUsable({
    dayKey,
    discoveryWindow
  });
  console.log("[daily-cycle] ingest-quality:done", ingestQuality);

  console.log("[daily-cycle] monitor:start", { dayKey });
  const monitor = await monitorActiveLeagues(dayKey);
  console.log("[daily-cycle] monitor:done", monitor);

  let teamGeoSeeds = null;
  let teamGeoBuild = null;
  let playerUsageWorkset = null;
  let playerUsageDeterministicCandidates = null;
  let playerUsageAiCandidateReview = null;
  let playerUsageAiCandidatePromotion = null;
  let playerUsageManualValidation = null;
  let playerUsageSeeds = null;
  let playerUsageManualDrafts = null;
  let playerUsageResearchTasks = null;
  let playerUsageManualImport = null;
  let playerUsageResearchRun = null;
  let playerUsageDetailsRefresh = null;
  let teamNewsWorkset = null;
  let teamNewsSeedValidation = null;
  let teamNewsSeeds = null;
  let teamNewsResearchTasks = null;
  let teamNewsResearchRun = null;
  let teamNewsSourceCoverage = null;
  let teamNewsSourceEnrichmentTasks = null;
  let teamNewsResearchReview = null;
  let teamNewsBuild = null;
  let authoritativeTerminalPromotion = null;
  let finalDetailsSync = null;
  let valueBuild = null;
  let fixtureAcquisitionReadiness = null;
  let valueCoverageReport = null;
  let valueSettlementReport = null;
  let valueSettlementSummary = null;
  let valueSettlementStatistics = null;
  let deploySnapshot = null;
  let finalizedDeploySnapshot = null;
  let finalizeValueBuild = null;
  let finalizeReadiness = null;
  let finalize = null;
  let historyAppend = null;
  let indexesRebuild = null;
  let catchUpIndexesRebuild = [];
  let historyCatchUp = [];
  let crossDayVerifiedFinalSupersession = null;
  let h2hFoundationRebuild = null;

  console.log("[daily-cycle] standings-build:start", { dayKey });

  const standingsBuild = await buildStandingsDay(
    dayKey,
    activeLeagues?.leagues || activeLeagues?.activeLeagues || []
  );

  console.log("[daily-cycle] standings-build:done", {
    ok: standingsBuild?.ok,
    dayKey: standingsBuild?.dayKey,
    leagueCount: standingsBuild?.leagueCount ?? 0,
    built: standingsBuild?.built ?? 0,
    skipped: standingsBuild?.skipped ?? 0
  });

  // ── Flashscore live standings refresh ────────────────────────────────────────
  // Replace stale scraped/derived tables with the CURRENT table from Flashscore's
  // own standings pages for every league in the ±1-day feed window (bra.2 was 4
  // matchdays behind on a 24-day-old Wikipedia scrape — systemic, not one-off).
  // Runs BEFORE the axis/ledger/gap-report so they see fresh played counts.
  console.log("[daily-cycle] fs-standings:start", { dayKey });
  try {
    const fsStandings = await refreshStandingsFromFlashscore();
    console.log("[daily-cycle] fs-standings:done", {
      targets: fsStandings?.targets ?? 0,
      refreshed: fsStandings?.refreshedCount ?? 0,
      implausible: fsStandings?.implausibleCount ?? 0,
      failed: fsStandings?.failedCount ?? 0
    });
  } catch (e) {
    console.error("[daily-cycle] fs-standings:error", e?.message);
  }

  // ── Matchday confirmation axis ───────────────────────────────────────────────
  // Stamp the deterministic matchday (round) per league from validated standings
  // (core/matchday-axis.js) onto league-memory. It's an independent axis to
  // confirm league state (expected-vs-actual) and the fail-closed integrity gate
  // for the rich details/UI below — a league with corrupt/cumulative standings
  // (blr.1 & co.) is flagged here and never surfaces a wrong table. Additive:
  // touches only matchday* fields, never state/season.
  console.log("[daily-cycle] matchday-axis:start", { dayKey });
  let matchdayAxis = null;
  try {
    matchdayAxis = buildMatchdayAxis();
    console.log("[daily-cycle] matchday-axis:done", {
      computed: matchdayAxis?.matchdayComputed ?? 0,
      anomalies: matchdayAxis?.anomalyCount ?? 0,
      softFlags: matchdayAxis?.softFlagCount ?? 0
    });
  } catch (e) {
    console.error("[daily-cycle] matchday-axis:error", e?.message);
  }

  // ── Full-season matchday ledger ──────────────────────────────────────────────
  // Extend the axis from one-round-per-league to one-round-per-fixture: for every
  // integrity-green league, impute a round onto every played fixture of the
  // current season (core/matchday-ledger.js) and persist it under
  // data/matchday-ledger. Each ledger's latest round is cross-checked against the
  // axis matchday so split/cup/season-boundary leagues are flagged, not trusted.
  // Runs after the axis because it consumes the same integrity gate. Additive.
  console.log("[daily-cycle] matchday-ledger:start", { dayKey });
  let matchdayLedger = null;
  try {
    matchdayLedger = buildMatchdayLedger();
    console.log("[daily-cycle] matchday-ledger:done", {
      built: matchdayLedger?.ledgersBuilt ?? 0,
      agree: (matchdayLedger?.ledgersBuilt ?? 0) - (matchdayLedger?.mismatchCount ?? 0),
      mismatches: matchdayLedger?.mismatchCount ?? 0,
      anomalies: matchdayLedger?.anomalyCount ?? 0
    });
  } catch (e) {
    console.error("[daily-cycle] matchday-ledger:error", e?.message);
  }

  console.log("[daily-cycle] team-geo-seeds:start", { dayKey });

  teamGeoSeeds = await applyTeamGeoSeedsDay(dayKey);

  console.log("[daily-cycle] team-geo-seeds:done", {
    ok: teamGeoSeeds?.ok,
    dayKey: teamGeoSeeds?.dayKey,
    seedCount: teamGeoSeeds?.seedCount ?? 0,
    appliedCount: teamGeoSeeds?.appliedCount ?? 0,
    unresolvedCount: teamGeoSeeds?.unresolvedCount ?? 0,
    beforeCoveragePct: teamGeoSeeds?.before?.coveragePct ?? 0,
    afterCoveragePct: teamGeoSeeds?.after?.coveragePct ?? 0,
    afterMissingCount: teamGeoSeeds?.after?.missingCount ?? 0
  });

  console.log("[daily-cycle] team-geo-build:start", { dayKey });

  teamGeoBuild = await buildTeamGeoDay(dayKey);

  console.log("[daily-cycle] team-geo-build:done", {
    ok: teamGeoBuild?.ok,
    dayKey: teamGeoBuild?.dayKey,
    totalTeams: teamGeoBuild?.totalTeams ?? 0,
    existingCount: teamGeoBuild?.existingCount ?? 0,
    missingCount: teamGeoBuild?.missingCount ?? 0,
    coveragePct: teamGeoBuild?.coveragePct ?? 0,
    file: teamGeoBuild?.file || null
  });

  // Provider-native round metadata must exist before details and the final deploy
  // snapshot are built. fixtures-all remains enrichment-only: it may annotate
  // existing canonical/display fixtures but cannot create match membership.
  console.log("[daily-cycle] display-fixture-enrichment:start", { dayKey });
  let displayFixtureEnrichment = null;
  try {
    displayFixtureEnrichment = await exportFixturesSnapshotDay(dayKey);
    console.log("[daily-cycle] display-fixture-enrichment:done", {
      ok: displayFixtureEnrichment?.ok,
      count: displayFixtureEnrichment?.count ?? 0,
      changed: displayFixtureEnrichment?.changed ?? null
    });
  } catch (error) {
    console.warn("[daily-cycle] display-fixture-enrichment:failed", {
      dayKey,
      error: String(error?.message || error)
    });
  }


  const globalHistoryCoverage = await runGlobalHistoryCoverageDay(dayKey, { recover: true });

  console.log("[daily-cycle] details-history-index-foundation:start", {
    dayKey
  });

  const detailsHistoryIndexFoundation =
    await ensureHistoryIndexFoundationForDay(dayKey);

  console.log("[daily-cycle] details-history-index-foundation:done", {
    ok: detailsHistoryIndexFoundation?.ok === true,
    dayKey,
    season: detailsHistoryIndexFoundation?.season || null,
    rebuilt: detailsHistoryIndexFoundation?.rebuilt === true,
    previousReason: detailsHistoryIndexFoundation?.previousReason || null,
    reason: detailsHistoryIndexFoundation?.reason || null,
    foundationFingerprint:
      detailsHistoryIndexFoundation?.foundationFingerprint || null
  });

  if (detailsHistoryIndexFoundation?.ok !== true) {
    const error = new Error(
      "details_history_index_foundation_not_ready"
    );
    error.code = "DETAILS_HISTORY_INDEX_FOUNDATION_NOT_READY";
    error.dayKey = dayKey;
    error.details = detailsHistoryIndexFoundation;
    throw error;
  }

  // Details validates both history-index and H2H foundations. A clean runner
  // can legitimately start with a missing/stale H2H foundation, so heal it
  // before the first detail is built. The final post-history rebuild remains
  // in place because settlement can mutate history later in this same run.
  console.log("[daily-cycle] details-h2h-foundation:start", {
    dayKey
  });

  const detailsH2HFoundation =
    ensureH2HFoundationBeforeDetails();

  console.log("[daily-cycle] details-h2h-foundation:done", {
    ok: detailsH2HFoundation?.ok === true,
    dayKey,
    rebuilt: detailsH2HFoundation?.rebuilt === true,
    previousReason: detailsH2HFoundation?.previousReason || null,
    artifactCount: detailsH2HFoundation?.artifactCount ?? 0,
    foundationFingerprint:
      detailsH2HFoundation?.foundationFingerprint ||
      detailsH2HFoundation?.validation?.artifact?.foundationFingerprint ||
      null
  });

  console.log("[daily-cycle] details-build:start", {
    dayKey,
    rebuild: detailsRebuild
  });

  const detailsBuild = await buildDetailsDay(dayKey, {
    rebuild: detailsRebuild
  });

  console.log("[daily-cycle] details-build:done", {
    ok: detailsBuild?.ok,
    dayKey: detailsBuild?.dayKey,
    rebuild: detailsRebuild,
    built: detailsBuild?.built ?? 0,
    skipped: detailsBuild?.skipped ?? 0
  });

  // ── Enrichment block: player-usage + team-news ───────────────────────────────
  // These steps depend on details/canonical fixtures existing for the day.
  // On World Cup days (or any day with no canonical fixtures), they skip gracefully.
  try {

  console.log("[daily-cycle] player-usage-workset:start", { dayKey });

  playerUsageWorkset = await buildPlayerUsageWorksetDay(dayKey);

  console.log("[daily-cycle] player-usage-workset:done", {
    ok: playerUsageWorkset?.ok,
    dayKey: playerUsageWorkset?.dayKey,
    teamCount: playerUsageWorkset?.teamCount ?? 0,
    missingCount: playerUsageWorkset?.missingCount ?? 0,
    insufficientCount: playerUsageWorkset?.insufficientCount ?? 0,
    okCount: playerUsageWorkset?.okCount ?? 0,
    file: playerUsageWorkset?.file || null
  });

  console.log("[daily-cycle] player-usage-deterministic-candidates:start", { dayKey });

  playerUsageDeterministicCandidates = await buildPlayerUsageDeterministicCandidatesDay(dayKey, {
    write: true
  });

  console.log("[daily-cycle] player-usage-deterministic-candidates:done", {
    ok: playerUsageDeterministicCandidates?.ok,
    dayKey: playerUsageDeterministicCandidates?.dayKey,
    dryRun: playerUsageDeterministicCandidates?.dryRun,
    detailsFileCount: playerUsageDeterministicCandidates?.detailsFileCount ?? 0,
    candidateReadyCount: playerUsageDeterministicCandidates?.candidateReadyCount ?? 0,
    candidateWrittenCount: playerUsageDeterministicCandidates?.candidateWrittenCount ?? 0,
    skippedExistingManualSeedCount: playerUsageDeterministicCandidates?.skippedExistingManualSeedCount ?? 0,
    failedValidationCount: playerUsageDeterministicCandidates?.failedValidationCount ?? 0,
    skippedInsufficientPlayersCount: playerUsageDeterministicCandidates?.skippedInsufficientPlayersCount ?? 0,
    file: playerUsageDeterministicCandidates?.file || null
  });

  console.log("[daily-cycle] player-usage-ai-candidate-review:start", { dayKey });

  playerUsageAiCandidateReview = await buildPlayerUsageAiCandidateReviewDay(dayKey);

  console.log("[daily-cycle] player-usage-ai-candidate-review:done", {
    ok: playerUsageAiCandidateReview?.ok,
    dayKey: playerUsageAiCandidateReview?.dayKey,
    candidateCount: playerUsageAiCandidateReview?.candidateCount ?? 0,
    needsReviewCount: playerUsageAiCandidateReview?.needsReviewCount ?? 0,
    approvedReadyForPromotionCount: playerUsageAiCandidateReview?.approvedReadyForPromotionCount ?? 0,
    invalidCandidateCount: playerUsageAiCandidateReview?.invalidCandidateCount ?? 0,
    notInWorksetCount: playerUsageAiCandidateReview?.notInWorksetCount ?? 0,
    promotableCount: playerUsageAiCandidateReview?.promotableCount ?? 0,
    reviewRequiredCount: playerUsageAiCandidateReview?.reviewRequiredCount ?? 0,
    file: playerUsageAiCandidateReview?.file || null
  });

  console.log("[daily-cycle] player-usage-ai-candidate-promotion:start", { dayKey });

  playerUsageAiCandidatePromotion = await promotePlayerUsageAiCandidatesDay(dayKey, {
    write: true
  });

  console.log("[daily-cycle] player-usage-ai-candidate-promotion:done", {
    ok: playerUsageAiCandidatePromotion?.ok,
    dayKey: playerUsageAiCandidatePromotion?.dayKey,
    dryRun: playerUsageAiCandidatePromotion?.dryRun,
    inputFileCount: playerUsageAiCandidatePromotion?.inputFileCount ?? 0,
    promotedCount: playerUsageAiCandidatePromotion?.promotedCount ?? 0,
    rejectedCount: playerUsageAiCandidatePromotion?.rejectedCount ?? 0,
    reviewRequiredCount: playerUsageAiCandidatePromotion?.reviewRequiredCount ?? 0,
    notInWorksetCount: playerUsageAiCandidatePromotion?.notInWorksetCount ?? 0,
    invalidRejectedCount: playerUsageAiCandidatePromotion?.invalidRejectedCount ?? 0,
    file: playerUsageAiCandidatePromotion?.file || null
  });

  console.log("[daily-cycle] player-usage-manual-validation:start", { dayKey });

  playerUsageManualValidation = await validatePlayerUsageManualResultsDay(dayKey);

  console.log("[daily-cycle] player-usage-manual-validation:done", {
    ok: playerUsageManualValidation?.ok,
    dayKey: playerUsageManualValidation?.dayKey,
    recordCount: playerUsageManualValidation?.recordCount ?? 0,
    acceptedCount: playerUsageManualValidation?.acceptedCount ?? 0,
    readyCount: playerUsageManualValidation?.readyCount ?? 0,
    partialCount: playerUsageManualValidation?.partialCount ?? 0,
    rejectedCount: playerUsageManualValidation?.rejectedCount ?? 0,
    notInWorksetCount: playerUsageManualValidation?.notInWorksetCount ?? 0,
    invalidJsonCount: playerUsageManualValidation?.invalidJsonCount ?? 0,
    file: playerUsageManualValidation?.file || null
  });

  console.log("[daily-cycle] player-usage-seeds:start", { dayKey });

  playerUsageSeeds = await applyPlayerUsageSeedsDay(dayKey);

  console.log("[daily-cycle] player-usage-seeds:done", {
    ok: playerUsageSeeds?.ok,
    dayKey: playerUsageSeeds?.dayKey,
    seedCount: playerUsageSeeds?.seedCount ?? 0,
    checkedCount: playerUsageSeeds?.checkedCount ?? 0,
    canonicalWriteCount: playerUsageSeeds?.canonicalWriteCount ?? 0,
    unresolvedCount: playerUsageSeeds?.unresolvedCount ?? 0,
    file: playerUsageSeeds?.file || null
  });

  if ((playerUsageSeeds?.canonicalWriteCount ?? 0) > 0) {
    console.log("[daily-cycle] player-usage-workset-refresh:start", { dayKey });

    playerUsageWorkset = await buildPlayerUsageWorksetDay(dayKey);

    console.log("[daily-cycle] player-usage-workset-refresh:done", {
      ok: playerUsageWorkset?.ok,
      dayKey: playerUsageWorkset?.dayKey,
      teamCount: playerUsageWorkset?.teamCount ?? 0,
      missingCount: playerUsageWorkset?.missingCount ?? 0,
      insufficientCount: playerUsageWorkset?.insufficientCount ?? 0,
      okCount: playerUsageWorkset?.okCount ?? 0,
      file: playerUsageWorkset?.file || null
    });
  }

  console.log("[daily-cycle] player-usage-manual-drafts:start", {
    dayKey,
    limit: normalizedPlayerUsageManualDraftLimit
  });

  playerUsageManualDrafts = await buildPlayerUsageManualDraftsDay(dayKey, {
    limit: normalizedPlayerUsageManualDraftLimit
  });

  console.log("[daily-cycle] player-usage-manual-drafts:done", {
    ok: playerUsageManualDrafts?.ok,
    dayKey: playerUsageManualDrafts?.dayKey,
    worksetTeamCount: playerUsageManualDrafts?.worksetTeamCount ?? 0,
    existingManualCount: playerUsageManualDrafts?.existingManualCount ?? 0,
    draftCount: playerUsageManualDrafts?.draftCount ?? 0,
    draftDir: playerUsageManualDrafts?.draftDir || null,
    file: playerUsageManualDrafts?.file || null
  });

  console.log("[daily-cycle] player-usage-research-tasks:start", { dayKey });

  playerUsageResearchTasks = await buildPlayerUsageResearchTasksDay(dayKey);

  console.log("[daily-cycle] player-usage-research-tasks:done", {
    ok: playerUsageResearchTasks?.ok,
    dayKey: playerUsageResearchTasks?.dayKey,
    taskCount: playerUsageResearchTasks?.taskCount ?? 0,
    file: playerUsageResearchTasks?.file || null
  });

  console.log("[daily-cycle] player-usage-manual-import:start", { dayKey });

  playerUsageManualImport = await importPlayerUsageManualResultsDay(dayKey);

  console.log("[daily-cycle] player-usage-manual-import:done", {
    ok: playerUsageManualImport?.ok,
    dayKey: playerUsageManualImport?.dayKey,
    inputFileCount: playerUsageManualImport?.inputFileCount ?? 0,
    importedCount: playerUsageManualImport?.importedCount ?? 0,
    rejectedCount: playerUsageManualImport?.rejectedCount ?? 0,
    file: playerUsageManualImport?.file || null
  });

  console.log("[daily-cycle] player-usage-research-run:start", {
    dayKey,
    maxTasks: normalizedPlayerUsageResearchMaxTasks
  });

  playerUsageResearchRun = await runPlayerUsageResearchTasksDay(dayKey, {
    maxTasks: normalizedPlayerUsageResearchMaxTasks
  });

  console.log("[daily-cycle] player-usage-research-run:done", {
    ok: playerUsageResearchRun?.ok,
    dayKey: playerUsageResearchRun?.dayKey,
    taskCount: playerUsageResearchRun?.taskCount ?? 0,
    acceptedPlayerUsageCount: playerUsageResearchRun?.acceptedPlayerUsageCount ?? 0,
    unresolvedPlayerUsageCount: playerUsageResearchRun?.unresolvedPlayerUsageCount ?? 0,
    canonicalWriteCount: playerUsageResearchRun?.canonicalWriteCount ?? 0,
    file: playerUsageResearchRun?.file || null
  });

  if (((playerUsageSeeds?.canonicalWriteCount ?? 0) + (playerUsageManualImport?.importedCount ?? 0) + (playerUsageResearchRun?.canonicalWriteCount ?? 0)) > 0) {
    console.log("[daily-cycle] player-usage-details-refresh:start", { dayKey });

    playerUsageDetailsRefresh = await buildDetailsDay(dayKey, {
      rebuild: true
    });

    console.log("[daily-cycle] player-usage-details-refresh:done", {
      ok: playerUsageDetailsRefresh?.ok,
      dayKey: playerUsageDetailsRefresh?.dayKey,
      built: playerUsageDetailsRefresh?.built ?? 0,
      skipped: playerUsageDetailsRefresh?.skipped ?? 0
    });
  }

  console.log("[daily-cycle] team-news-workset:start", { dayKey });

  teamNewsWorkset = await buildTeamNewsWorksetDay(dayKey);

  console.log("[daily-cycle] team-news-workset:done", {
    ok: teamNewsWorkset?.ok,
    dayKey: teamNewsWorkset?.dayKey,
    taskCount: teamNewsWorkset?.taskCount ?? 0,
    existingCanonicalCount: teamNewsWorkset?.existingCanonicalCount ?? 0,
    missingCanonicalCount: teamNewsWorkset?.missingCanonicalCount ?? 0,
    file: teamNewsWorkset?.file || null
  });

  console.log("[daily-cycle] team-news-seeds-validation:start", { dayKey });

  teamNewsSeedValidation = validateTeamNewsSeedsDay(dayKey);

  console.log("[daily-cycle] team-news-seeds-validation:done", {
    ok: teamNewsSeedValidation?.ok,
    dayKey: teamNewsSeedValidation?.dayKey,
    recordCount: teamNewsSeedValidation?.recordCount ?? 0,
    acceptedCount: teamNewsSeedValidation?.acceptedCount ?? 0,
    rejectedCount: teamNewsSeedValidation?.rejectedCount ?? 0
  });

  console.log("[daily-cycle] team-news-seeds-apply:start", { dayKey });

  teamNewsSeeds = applyTeamNewsSeedsDay(dayKey);

  console.log("[daily-cycle] team-news-seeds-apply:done", {
    ok: teamNewsSeeds?.ok,
    dayKey: teamNewsSeeds?.dayKey,
    seedCount: teamNewsSeeds?.seedCount ?? 0,
    acceptedCount: teamNewsSeeds?.acceptedCount ?? 0,
    rejectedCount: teamNewsSeeds?.rejectedCount ?? 0,
    canonicalWriteCount: teamNewsSeeds?.canonicalWriteCount ?? 0
  });

  if ((teamNewsSeeds?.canonicalWriteCount ?? 0) > 0) {
    console.log("[daily-cycle] team-news-workset-refresh-after-seeds:start", { dayKey });

    teamNewsWorkset = await buildTeamNewsWorksetDay(dayKey);

    console.log("[daily-cycle] team-news-workset-refresh-after-seeds:done", {
      ok: teamNewsWorkset?.ok,
      teamsCount: teamNewsWorkset?.teamsCount ?? 0,
      existingCount: teamNewsWorkset?.existingCount ?? 0,
      missingCount: teamNewsWorkset?.missingCount ?? 0,
      needsAcquisitionCount: teamNewsWorkset?.needsAcquisitionCount ?? 0
    });
  }

  // Deterministic team-news source BEFORE the research pipeline: one TM
  // "suspensions & injuries" page per league fills most teams, so research
  // tasks only target what TM has no competition page for.
  console.log("[daily-cycle] team-news-transfermarkt:start", { dayKey });

  try {
    const teamNewsTm = await acquireTeamNewsTransfermarktDay(dayKey);

    console.log("[daily-cycle] team-news-transfermarkt:done", {
      ok: teamNewsTm?.ok,
      dayKey: teamNewsTm?.dayKey,
      totalTeams: teamNewsTm?.totalTeams ?? 0,
      writtenCount: teamNewsTm?.writtenCount ?? 0,
      withAbsencesCount: teamNewsTm?.withAbsencesCount ?? 0,
      checkedEmptyCount: teamNewsTm?.checkedEmptyCount ?? 0,
      unmatchedTeamCount: teamNewsTm?.unmatchedTeamCount ?? 0,
      leaguesWithoutSource: teamNewsTm?.leaguesWithoutSource?.length ?? 0
    });

    if ((teamNewsTm?.writtenCount ?? 0) > 0) {
      console.log("[daily-cycle] team-news-workset-refresh-after-tm:start", { dayKey });

      teamNewsWorkset = await buildTeamNewsWorksetDay(dayKey);

      console.log("[daily-cycle] team-news-workset-refresh-after-tm:done", {
        ok: teamNewsWorkset?.ok,
        teamsCount: teamNewsWorkset?.teamsCount ?? 0,
        existingCount: teamNewsWorkset?.existingCount ?? 0,
        missingCount: teamNewsWorkset?.missingCount ?? 0
      });
    }
  } catch (err) {
    console.error("[daily-cycle] team-news-transfermarkt:error", err?.message || err);
  }

  console.log("[daily-cycle] team-news-research-tasks:start", { dayKey });

  teamNewsResearchTasks = await buildTeamNewsResearchTasksDay(dayKey, {
    maxTeams: normalizedTeamNewsMaxTeams
  });

  console.log("[daily-cycle] team-news-research-tasks:done", {
    ok: teamNewsResearchTasks?.ok,
    dayKey: teamNewsResearchTasks?.dayKey,
    taskCount: teamNewsResearchTasks?.taskCount ?? 0,
    file: teamNewsResearchTasks?.file || null
  });

  console.log("[daily-cycle] team-news-research-run:start", { dayKey });

  teamNewsResearchRun = await runTeamNewsResearchTasksDay(dayKey, {
    maxTasks: normalizedTeamNewsResearchMaxTasks
  });

  console.log("[daily-cycle] team-news-research-run:done", {
    ok: teamNewsResearchRun?.ok,
    dayKey: teamNewsResearchRun?.dayKey,
    taskCount: teamNewsResearchRun?.taskCount ?? 0,
    acceptedCandidateCount: teamNewsResearchRun?.acceptedCandidateCount ?? 0,
    unresolvedCandidateCount: teamNewsResearchRun?.unresolvedCandidateCount ?? 0,
    canonicalWriteCount: teamNewsResearchRun?.canonicalWriteCount ?? 0,
    promoteCanonical: teamNewsResearchRun?.promoteCanonical === true,
    candidateOnly: teamNewsResearchRun?.candidateOnly === true,
    file: teamNewsResearchRun?.file || null
  });

  console.log("[daily-cycle] team-news-source-coverage:start", { dayKey });

  teamNewsSourceCoverage = await buildTeamNewsSourceCoverageReportDay(dayKey);
  teamNewsSourceCoverage = normalizeTeamNewsSourceCoverageReportDay(dayKey);

  console.log("[daily-cycle] team-news-source-coverage:done", {
    ok: teamNewsSourceCoverage?.ok,
    dayKey: teamNewsSourceCoverage?.dayKey,
    changedRows: teamNewsSourceCoverage?.changedRows ?? 0,
    missingOfficialSourceCoverageCount: teamNewsSourceCoverage?.missingOfficialSourceCoverageCount ?? 0,
    file: teamNewsSourceCoverage?.file || null,
    backlogFile: teamNewsSourceCoverage?.backlog?.file || null,
    backlogTotalRows: teamNewsSourceCoverage?.backlog?.totalRows ?? 0
  });

  console.log("[daily-cycle] team-news-source-enrichment-tasks:start", { dayKey });

  teamNewsSourceEnrichmentTasks = buildTeamNewsSourceEnrichmentTasksDay(dayKey);

  console.log("[daily-cycle] team-news-source-enrichment-tasks:done", {
    ok: teamNewsSourceEnrichmentTasks?.ok,
    dayKey: teamNewsSourceEnrichmentTasks?.dayKey,
    totalTasks: teamNewsSourceEnrichmentTasks?.totalTasks ?? 0,
    file: teamNewsSourceEnrichmentTasks?.file || null
  });

  console.log("[daily-cycle] team-news-research-review:start", { dayKey });

  teamNewsResearchReview = await buildTeamNewsResearchReviewDay(dayKey);

  console.log("[daily-cycle] team-news-research-review:done", {
    ok: teamNewsResearchReview?.ok,
    dayKey: teamNewsResearchReview?.dayKey,
    reviewRowCount: teamNewsResearchReview?.reviewRowCount ?? 0,
    needsReviewCount: teamNewsResearchReview?.needsReviewCount ?? 0,
    approvedReadyForPromotionCount: teamNewsResearchReview?.approvedReadyForPromotionCount ?? 0,
    invalidCandidateCount: teamNewsResearchReview?.invalidCandidateCount ?? 0,
    unresolvedCandidateCount: teamNewsResearchReview?.unresolvedCandidateCount ?? 0,
    promotableCount: teamNewsResearchReview?.promotableCount ?? 0,
    reviewRequiredCount: teamNewsResearchReview?.reviewRequiredCount ?? 0,
    file: teamNewsResearchReview?.file || null
  });

  console.log("[daily-cycle] team-news-build:start", { dayKey });

  teamNewsBuild = await buildTeamNewsDay(dayKey);

  console.log("[daily-cycle] team-news-build:done", {
    ok: teamNewsBuild?.ok,
    dayKey: teamNewsBuild?.dayKey,
    totalTeams: teamNewsBuild?.totalTeams ?? 0,
    existingCount: teamNewsBuild?.existingCount ?? 0,
    missingCount: teamNewsBuild?.missingCount ?? 0,
    coveragePct: teamNewsBuild?.coveragePct ?? 0
  });

  } catch (enrichErr) {
    console.warn("[daily-cycle] enrichment-block:skipped", enrichErr?.message || enrichErr);
  }
  // ── End enrichment block ─────────────────────────────────────────────────────

  console.log("[daily-cycle] fixture-acquisition-v2-readiness:start", { dayKey });

  const fixtureAcquisitionReadinessPath = resolveDataPath(
    `football-truth/_diagnostics/fixture-acquisition-v2-readiness/${dayKey}.fixture-acquisition-v2-readiness.json`
  );

  const fixtureAcquisitionReadinessRun = await runBoundedNodeJob(
    [
      "engine-v1/jobs/build-fixture-acquisition-v2-readiness.js",
      "--date",
      dayKey,
      "--output",
      fixtureAcquisitionReadinessPath
    ],
    "fixture-acquisition-v2-readiness"
  );

  fixtureAcquisitionReadiness = (fixtureAcquisitionReadinessRun.status === 0 && !fixtureAcquisitionReadinessRun.error
    ? readJsonIfExists(fixtureAcquisitionReadinessPath) : null) || {
    ok: false,
    stage: "fixture_acquisition_v2_readiness_missing_output",
    dayKey,
    summary: {},
    error: fixtureAcquisitionReadinessRun?.error || null
  };

  const fixtureAcquisitionReadinessSummary = compactFixtureAcquisitionReadiness(
    fixtureAcquisitionReadiness
  );

  console.log("[daily-cycle] fixture-acquisition-v2-readiness:done", {
    ok: fixtureAcquisitionReadinessSummary.ok,
    dayKey: fixtureAcquisitionReadinessSummary.dayKey,
    canonicalFixtureRows: fixtureAcquisitionReadinessSummary.canonicalFixtureRows,
    readyRows: fixtureAcquisitionReadinessSummary.readyRows,
    unsafeRows: fixtureAcquisitionReadinessSummary.unsafeRows,
    blockedRows: fixtureAcquisitionReadinessSummary.blockedRows,
    espnOnlyCanonicalFixtures: fixtureAcquisitionReadinessSummary.espnOnlyCanonicalFixtures,
    missingNonEspnProviderCapability: fixtureAcquisitionReadinessSummary.missingNonEspnProviderCapability
  });

  // VALUE IS PURE-STATS AND ODDS-FREE (hard firewall). buildValueDay derives
  // picks ONLY from history/priors/standings/form via evaluateMatchValue — it
  // never reads odds. The fixture-acquisition-v2 readiness report above is kept
  // for DIAGNOSTICS only; it must NOT gate value. Its "verified fixture provider"
  // predicate is unachievable (no league ever has a configured verified provider,
  // so readyRows is permanently 0) and was silently zeroing the pure-stats value
  // panel every day. A fixture with no statistical backing already yields no pick
  // from the engine, which is the correct, stats-based guard.
  console.log("[daily-cycle] value-build:start", {
    dayKey,
    readinessOk: fixtureAcquisitionReadinessSummary.ok
  });

  const valueFoundationSeason = resolveSeasonFromDay(dayKey);
  if (!validateHistoryIndexFoundationSync(valueFoundationSeason).ok) {
    const rebuilt = await buildCurrentSeasonIndexes({ season: valueFoundationSeason, dayKey });
    if (rebuilt?.ok !== true || !validateHistoryIndexFoundationSync(valueFoundationSeason).ok) {
      throw new Error("value_history_index_foundation_not_ready");
    }
  }
  if (!validateModelPriorsFoundationSync(valueFoundationSeason).ok) {
    const rebuilt = await buildModelPriors({ targetSeason: valueFoundationSeason });
    if (rebuilt?.ok !== true || !validateModelPriorsFoundationSync(valueFoundationSeason).ok) {
      throw new Error("value_model_priors_foundation_not_ready");
    }
  }
  valueBuild = await buildValueDay(dayKey, { rebuild: true });

  // Preserve the first production observation before the remaining cycle can
  // cross Athens midnight. Existing signed observations remain authoritative.
  checkpointDailyPlanA(dayKey, valueBuild);

  console.log("[daily-cycle] value-build:done", {
    ok: valueBuild?.ok,
    date: valueBuild?.date,
    count: valueBuild?.count ?? 0
  });

  console.log("[daily-cycle] four-plan-settlement-bundle:start", {
    dayKey
  });

  const valueSettlementBundlePath =
    `data/football-truth/_diagnostics/value-settlement-daily-cycle/${dayKey}.four-plan-settlement-bundle.json`;

  const valueSettlementSummaryPath =
    `data/football-truth/_settlement-summaries/${dayKey}.value-settlement-summary.json`;

  const valueSettlementStatisticsPath =
    `data/football-truth/_settlement-statistics/value-settlement-statistics-${dayKey}_to_${dayKey}.json`;

  try {
    const settlementBundleRun = await runBoundedNodeJob([
      "./engine-v1/jobs/build-four-plan-settlement-bundle-day.js",
      "--date",
      dayKey
    ], "four-plan-value-settlement-bundle");
    if (settlementBundleRun.status !== 0 || settlementBundleRun.error) {
      throw new Error(`four_plan_settlement_bundle_execution_failed:${settlementBundleRun.error || settlementBundleRun.status}`);
    }

    valueSettlementReport =
      readJsonIfExists(
        valueSettlementBundlePath
      );

    valueSettlementSummary =
      readJsonIfExists(
        valueSettlementSummaryPath
      );

    if (
      valueSettlementReport?.ok !== true ||
      valueSettlementReport?.guarantees
        ?.fourPlanComplete !== true
    ) {
      throw new Error(
        "four_plan_settlement_bundle_not_complete"
      );
    }

    if (
      valueSettlementSummary?.ok !== true ||
      valueSettlementSummary?.planKey !==
        "FOUR_PLAN" ||
      Number(
        valueSettlementSummary?.summary
          ?.planCount || 0
      ) !== 4
    ) {
      throw new Error(
        "four_plan_aggregate_summary_invalid"
      );
    }

    const settlementStatisticsRun = await runBoundedNodeJob([
      "./engine-v1/jobs/build-value-settlement-statistics-range.js",
      "--start",
      dayKey,
      "--end",
      dayKey,
      "--output",
      valueSettlementStatisticsPath
    ], "four-plan-value-settlement-statistics");
    if (settlementStatisticsRun.status !== 0 || settlementStatisticsRun.error) {
      throw new Error(`four_plan_settlement_statistics_execution_failed:${settlementStatisticsRun.error || settlementStatisticsRun.status}`);
    }

    valueSettlementStatistics =
      readJsonIfExists(
        valueSettlementStatisticsPath
      );

    if (
      valueSettlementStatistics?.ok !== true
    ) {
      throw new Error(
        "four_plan_settlement_statistics_not_ok"
      );
    }

    console.log(
      "[daily-cycle] four-plan-settlement-bundle:done",
      {
        ok: true,
        dayKey,
        requiredPlans:
          valueSettlementReport?.requiredPlans ||
          [],
        presentPlans:
          valueSettlementReport?.presentPlans ||
          [],
        settlementBundle:
          valueSettlementBundlePath,
        settlementSummary:
          valueSettlementSummaryPath,
        settlementStatistics:
          valueSettlementStatisticsPath,
        totalRows:
          valueSettlementSummary?.summary
            ?.totalRows ?? 0,
        settledRows:
          valueSettlementSummary?.summary
            ?.settledRows ?? 0,
        unresolvedRows:
          valueSettlementSummary?.summary
            ?.unresolvedRows ?? 0,
        winRows:
          valueSettlementSummary?.summary
            ?.winRows ?? 0,
        lossRows:
          valueSettlementSummary?.summary
            ?.lossRows ?? 0,
        byPlan:
          valueSettlementStatistics?.byPlan ||
          {},
        statisticsWinRate:
          valueSettlementStatistics?.summary
            ?.winRate ?? null,
        valueWrites: false,
        fixtureWrites: false,
        historyWrites: false,
        detailsWrites: false,
        finalResultWrites: false
      }
    );
  } catch (error) {
    valueSettlementReport = {
      ok: false,
      stage:
        "four_plan_settlement_bundle_failed",
      dayKey,
      error:
        error?.message || String(error),
      requiredPlans: ["A", "A2", "B", "B2"],
      valueWrites: false,
      fixtureWrites: false,
      historyWrites: false,
      detailsWrites: false,
      finalResultWrites: false
    };

    valueSettlementSummary = {
      ok: false,
      dayKey,
      planKey: "FOUR_PLAN",
      error: valueSettlementReport.error
    };

    valueSettlementStatistics = {
      ok: false,
      dayKey,
      error: valueSettlementReport.error
    };

    console.warn(
      "[daily-cycle] four-plan-settlement-bundle:warn",
      {
        ok: false,
        dayKey,
        error:
          valueSettlementReport.error,
        requiredPlans:
          valueSettlementReport.requiredPlans,
        valueWrites: false,
        fixtureWrites: false,
        historyWrites: false,
        detailsWrites: false,
        finalResultWrites: false
      }
    );
  }
  console.log(
    "[daily-cycle] authoritative-terminal-promotion:start",
    { dayKey }
  );

  authoritativeTerminalPromotion =
    promoteAuthoritativeTerminalOverlaysDay(
      dayKey,
      {
        write: true
      }
    );

  if (authoritativeTerminalPromotion?.ok !== true) {
    const error =
      new Error(
        "authoritative_terminal_promotion_failed"
      );

    error.code =
      "AUTHORITATIVE_TERMINAL_PROMOTION_FAILED";

    error.dayKey =
      dayKey;

    error.promotion =
      authoritativeTerminalPromotion;

    throw error;
  }

  console.log(
    "[daily-cycle] authoritative-terminal-promotion:done",
    {
      ok:
        authoritativeTerminalPromotion?.ok,
      dayKey:
        authoritativeTerminalPromotion?.dayKey,
      candidateRows:
        authoritativeTerminalPromotion?.candidateRows ?? 0,
      promotedRows:
        authoritativeTerminalPromotion?.promotedRows ?? 0,
      unchangedRows:
        authoritativeTerminalPromotion?.unchangedRows ?? 0,
      rejectedRows:
        authoritativeTerminalPromotion?.rejectedRows ?? 0,
      ambiguousProviderIds:
        authoritativeTerminalPromotion?.ambiguousProviderIds ?? 0,
      byReason:
        authoritativeTerminalPromotion?.byReason || {}
    }
  );

  console.log("[daily-cycle] final-details-sync:start", { dayKey });

  finalDetailsSync = await buildDetailsDay(dayKey, {
    rebuild: true
  });

  console.log("[daily-cycle] final-details-sync:done", {
    ok: finalDetailsSync?.ok,
    dayKey: finalDetailsSync?.dayKey,
    built: finalDetailsSync?.built ?? 0,
    skipped: finalDetailsSync?.skipped ?? 0
  });

  console.log("[daily-cycle] value-coverage-report:start", { dayKey });

  valueCoverageReport = await buildValueCoverageReportDay(dayKey);

  console.log("[daily-cycle] value-coverage-report:done", {
    ok: valueCoverageReport?.ok,
    dayKey: valueCoverageReport?.dayKey,
    file: valueCoverageReport?.file || null,
    valueReturned: valueCoverageReport?.counts?.valueReturned ?? 0,
    valueNull: valueCoverageReport?.counts?.valueNull ?? 0,
    minimumRecentSampleNull: valueCoverageReport?.counts?.minimumRecentSampleNull ?? 0,
    nullByClass: valueCoverageReport?.breakdown?.nullByClass || {}
  });

  console.log("[daily-cycle] deploy-snapshot-export:start", { dayKey });

  // ODDS↔VALUE FIREWALL: value is already built (pure-stats buildValueDay above)
  // and written to data/value/<day>.json, which the deploy snapshot export copies
  // to snapshot value.json. The old deriveValueFromOdds bridge was REMOVED here —
  // odds must not participate in any value computation, not even as a transport
  // artifact. Odds live only in the middle + two right panels (opening→current
  // drift), never in value.

  deploySnapshot = await Promise.resolve(exportDeploySnapshotDay(dayKey));

  console.log("[daily-cycle] deploy-snapshot-export:done", {
    ok: deploySnapshot?.ok,
    date: deploySnapshot?.date,
    hash: deploySnapshot?.hash,
    counts: deploySnapshot?.counts,
    coverage: deploySnapshot?.coverage
  });

  // Invariant check — runs after deploy snapshot so all artifacts exist
  try {
    const invariant = await runSnapshotInvariantCheck(dayKey);
    console.log("[daily-cycle] invariant-check:done", {
      blocked: invariant.blocked?.length ?? 0,
      autoFixed: invariant.autoFixed?.length ?? 0,
      warnings: invariant.warnings?.length ?? 0,
      valueSafe: invariant.valueSafe
    });
  } catch (e) {
    console.error("[daily-cycle] invariant-check:error", e?.message);
  }

  // League gap report — per-slug declared→expected→canonical→snapshot→value
  // readiness so coverage losses (season-calendar cuts, provider zero-events)
  // are visible instead of silently shrinking the day's fixture count.
  try {
    const gapReport = buildLeagueGapReportDay(dayKey);
    console.log("[daily-cycle] league-gap-report:done", {
      byStatus: gapReport?.summary?.byStatus,
      lostExpectedMatches: gapReport?.summary?.lostExpectedMatches,
      activeTeamNewsReady: gapReport?.summary?.activeTeamNewsReady,
      travelCoverage: gapReport?.summary?.travelCoverage,
      playerUsageCoverage: gapReport?.summary?.playerUsageCoverage,
      broken: (gapReport?.broken || []).map(b => b.slug)
    });
  } catch (e) {
    console.error("[daily-cycle] league-gap-report:error", e?.message);
  }

  // Per-bookmaker odds (EU/Asian/Betfair panels + partial Greek via OddsPapi).
  // Runs after deploy snapshot so our match list is available for team matching.
  try {
    const multiOdds = await fetchMultiBookmakerOdds(dayKey);
    console.log("[daily-cycle] multi-bookmaker-odds", { fetched: multiOdds.fetched, total: multiOdds.total });
  } catch (e) { console.log("[daily-cycle] multi-bookmaker-odds:skip", String(e?.message || e)); }

  // Real bookmaker odds via odds-api.io (Greek/EU/Asian/Betfair panels) for
  // today + the next 6 days so "opening" is frozen days before the match.
  // One shared request budget keeps the whole cycle under the free-tier
  // hourly cap; today runs first so it wins when the cap bites.
  try {
    const oddsBudget = createOddsApiIoBudget();
    const todayOdds = await fetchOddsApiIoDay(dayKey, oddsBudget);
    console.log("[daily-cycle] odds-api-io-today", { fetched: todayOdds.fetched, skipped: todayOdds.skipped || 0 });

    const prefetch = await prefetchUpcomingOdds(dayKey, 6, oddsBudget);
    console.log("[daily-cycle] prefetch-upcoming-odds", { fetched: prefetch.fetched, requestsUsed: prefetch.requestsUsed, limitHit: prefetch.limitHit || false });
  } catch (e) { console.log("[daily-cycle] odds-api-io:skip", String(e?.message || e)); }

  if (doFinalize) {
    console.log("[daily-cycle] finalize-live-status-refresh:start", { finalizeDayKey });

    const finalizeLiveStatusRefresh = await runLiveStatusRefreshDay(finalizeDayKey, {
      includeAllOpenStates: true,
      reason: "previous_day_finalization"
    });

    console.log("[daily-cycle] finalize-live-status-refresh:done", {
      ok: finalizeLiveStatusRefresh?.ok,
      dayKey: finalizeLiveStatusRefresh?.dayKey,
      targetLeagueCount: finalizeLiveStatusRefresh?.targetLeagueCount ?? 0,
      fetchedLeagueCount: finalizeLiveStatusRefresh?.fetchedLeagueCount ?? 0,
      failedLeagueCount: finalizeLiveStatusRefresh?.failedLeagueCount ?? 0,
      matchedRows: finalizeLiveStatusRefresh?.matchedRows ?? 0,
      changedRows: finalizeLiveStatusRefresh?.changedRows ?? 0,
      writtenLeagueCount: finalizeLiveStatusRefresh?.writtenLeagueCount ?? 0
    });

    // Cross-source finalization: the ESPN refresh above can only terminalize
    // leagues ESPN carries — Flashscore-only/odds-only leagues stayed
    // STATUS_SCHEDULED forever, keeping readiness permanently unsafe and
    // starving the season-history append. Upgrade open rows from the
    // league-memory results truth store (unique-hit-or-skip, never fabricates).
    console.log("[daily-cycle] finalize-results-truth-sweep:start", { finalizeDayKey });
    try {
      const truthSweep = applyResultsTruthToCanonicalDay(finalizeDayKey);
      console.log("[daily-cycle] finalize-results-truth-sweep:done", {
        ok: truthSweep?.ok,
        dayKey: truthSweep?.dayKey,
        leaguesScanned: truthSweep?.leaguesScanned ?? 0,
        leaguesWritten: truthSweep?.leaguesWritten ?? 0,
        rowsUpgraded: truthSweep?.rowsUpgraded ?? 0,
        byLeague: truthSweep?.byLeague || {}
      });
    } catch (e) {
      console.warn("[daily-cycle] finalize-results-truth-sweep:failed", String(e?.message || e));
    }

    console.log(
      "[daily-cycle] finalize-authoritative-terminal-promotion:start",
      {
        finalizeDayKey
      }
    );

    const finalizeAuthoritativeTerminalPromotion =
      promoteAuthoritativeTerminalOverlaysDay(
        finalizeDayKey,
        {
          write: true
        }
      );

    if (finalizeAuthoritativeTerminalPromotion?.ok !== true) {
      const error =
        new Error(
          "finalize_authoritative_terminal_promotion_failed"
        );

      error.code =
        "FINALIZE_AUTHORITATIVE_TERMINAL_PROMOTION_FAILED";

      error.dayKey =
        finalizeDayKey;

      error.promotion =
        finalizeAuthoritativeTerminalPromotion;

      throw error;
    }

    console.log(
      "[daily-cycle] finalize-authoritative-terminal-promotion:done",
      {
        ok:
          finalizeAuthoritativeTerminalPromotion.ok,
        dayKey:
          finalizeAuthoritativeTerminalPromotion.dayKey,
        candidateRows:
          finalizeAuthoritativeTerminalPromotion.candidateRows ?? 0,
        promotedRows:
          finalizeAuthoritativeTerminalPromotion.promotedRows ?? 0,
        unchangedRows:
          finalizeAuthoritativeTerminalPromotion.unchangedRows ?? 0,
        rejectedRows:
          finalizeAuthoritativeTerminalPromotion.rejectedRows ?? 0,
        ambiguousProviderIds:
          finalizeAuthoritativeTerminalPromotion.ambiguousProviderIds ?? 0,
        byReason:
          finalizeAuthoritativeTerminalPromotion.byReason || {}
      }
    );

    console.log("[daily-cycle] finalize-canonical-sync:start", { finalizeDayKey });

    const finalizeCanonicalSync = syncCanonicalFixturesToJsonDbDay(finalizeDayKey);

    console.log("[daily-cycle] finalize-canonical-sync:done", {
      ok: finalizeCanonicalSync?.ok,
      dayKey: finalizeCanonicalSync?.dayKey,
      canonicalRows: finalizeCanonicalSync?.canonicalRows ?? finalizeCanonicalSync?.rows ?? null,
      written: finalizeCanonicalSync?.written ?? null,
      output: finalizeCanonicalSync?.output || null
    });

    console.log("[daily-cycle] finalization-readiness:start", { finalizeDayKey });

    finalizeReadiness = auditFinalizationReadinessDay(finalizeDayKey);

    console.log("[daily-cycle] finalization-readiness:done", {
      ok: finalizeReadiness?.ok,
      dayKey: finalizeReadiness?.dayKey,
      fixtures: finalizeReadiness?.fixtures ?? 0,
      terminal: finalizeReadiness?.terminal ?? 0,
      terminalMissingScore: finalizeReadiness?.terminalMissingScore ?? 0,
      open: finalizeReadiness?.open ?? 0,
      duplicateIdCount: finalizeReadiness?.duplicateIdCount ?? 0,
      safeToFinalizeStats: Boolean(finalizeReadiness?.safeToFinalizeStats),
      openByStatus: finalizeReadiness?.openByStatus || {},
      openByLeague: finalizeReadiness?.openByLeague || {}
    });

    console.log("[daily-cycle] finalize-value-build:start", { finalizeDayKey });
    finalizeValueBuild = await buildValueDay(finalizeDayKey, { rebuild: false });
    console.log("[daily-cycle] finalize-value-build:done", {
      ok: finalizeValueBuild?.ok,
      date: finalizeValueBuild?.date,
      count: finalizeValueBuild?.count ?? 0
    });

    console.log("[daily-cycle] finalize:start", { finalizeDayKey });
    finalize = await finalizeDayIfSafe(finalizeDayKey);
    console.log("[daily-cycle] finalize:done", finalize);

    // Snapshot re-export + pick settlement run REGARDLESS of finalize.ok.
    // finalizeDayIfSafe answers "is the WHOLE day terminal?" — gating
    // settlement on it let one open row hold every settled result hostage
    // (2026-07-07: pre_exists on 3 rows skipped this block, so the
    // just-swept Keflavik FT never reached its pick — UNRESOLVED with the
    // score sitting in canonical). Settling the results we DO know must not
    // wait for the last unknown one; finalize.ok keeps gating only the
    // history append below.
    try {
      console.log("[daily-cycle] finalized-detail-rebuild:start", { finalizeDayKey });

      // The results-truth sweep above may terminalize canonical rows after the
      // previous day's details were already built. A normal detail build skips
      // existing files, so the snapshot can otherwise preserve STATUS_SCHEDULED
      // and 0-0 while canonical truth is FT with a real score. Force one rebuild
      // before the previous-day snapshot export so fixtures, details, final-result
      // export and Value settlement all consume the same terminal truth.
      const finalizedDetailRebuild = await buildDetailsDay(finalizeDayKey, {
        rebuild: true
      });

      console.log("[daily-cycle] finalized-detail-rebuild:done", {
        ok: finalizedDetailRebuild?.ok,
        dayKey: finalizedDetailRebuild?.dayKey,
        built: finalizedDetailRebuild?.built ?? 0,
        skipped: finalizedDetailRebuild?.skipped ?? 0
      });

      console.log("[daily-cycle] finalized-deploy-snapshot-export:start", { finalizeDayKey });

      // preserveValue: this re-export now runs every night regardless of
      // finalize.ok (see above). Without it, exportDeploySnapshotDay rebuilds
      // value.json fresh from data/value/<day>.json — and for a day whose
      // matches are all FT, that rebuild legitimately returns 0 picks,
      // silently wiping the frozen pre-match picks the day was committed
      // with (regression caught 2026-07-07: Super Nova's already-settled WIN
      // and Keflavik's pick both disappeared from data/deploy-snapshots/
      // 2026-07-06/value.json, count 2 -> 0). preserveValue keeps the
      // existing committed picks; only settlement (export-verified-final-
      // results-day + comparison, below) may change their result field.
      finalizedDeploySnapshot = await Promise.resolve(exportDeploySnapshotDay(finalizeDayKey, {
        updateLatest: false,
        preserveValue: true
      }));

      console.log("[daily-cycle] finalized-deploy-snapshot-export:done", {
        ok: finalizedDeploySnapshot?.ok,
        date: finalizedDeploySnapshot?.date,
        hash: finalizedDeploySnapshot?.hash,
        counts: finalizedDeploySnapshot?.counts,
        coverage: finalizedDeploySnapshot?.coverage,
        latestUpdated: finalizedDeploySnapshot?.latestUpdated
      });

      // Re-settle the finalized day's value picks against the freshly-exported
      // snapshot. The value settlement pipeline (verified final results →
      // Plan A/B comparison) otherwise runs ONLY for the current DAY_KEY (in
      // daily-deploy-snapshot.yml + intraday), so a pick whose match kicks off
      // late — after the day's last comparison run — stays UNRESOLVED forever
      // even though the result later lands (audit 2026-07-07: isl.1
      // Keflavik v Fram 19:15Z settled on nobody). Running the same sequence
      // here for finalizeDayKey (yesterday) lets any result captured by the
      // finalize live-status refresh + results-truth sweep above settle the
      // picks.
      console.log("[daily-cycle] finalize-value-resettle:start", { finalizeDayKey });
      await resettleValueDayBounded(finalizeDayKey, "finalize", -1);
      console.log("[daily-cycle] finalize-value-resettle:done", { finalizeDayKey });
    } catch (e) {
      console.warn("[daily-cycle] finalize-value-resettle:failed", String(e?.message || e));
    }

    historyAppend = finalize?.historyAppend ?? null;
    if (finalize?.ok) {
      if (finalizeReadiness?.safeToFinalizeStats && historyAppend?.ok === true) {
        console.log("[daily-cycle] history-append:done", historyAppend);

        // Keep <season>.report.json in sync with the store it describes —
        // derived from store contents, so it can never drift like the old
        // one-shot backfill report did.
        try {
          const historyReport = buildHistoryReport(
            historyAppend?.season || undefined
          );
          console.log("[daily-cycle] history-report:done", historyReport);
        } catch (e) {
          console.warn("[daily-cycle] history-report:failed", String(e?.message || e));
        }

        console.log("[daily-cycle] indexes-rebuild:start", { finalizeDayKey });
        indexesRebuild = await rebuildIndexesForSeason(finalizeDayKey);
        console.log("[daily-cycle] indexes-rebuild:done", {
          ok: indexesRebuild?.ok,
          season: indexesRebuild?.season
        });
      } else {
        historyAppend ??= {
          ok: false,
          skipped: true,
          reason: "unsafe_finalization_readiness",
          dayKey: finalizeDayKey,
          readiness: finalizeReadiness
            ? {
                fixtures: finalizeReadiness.fixtures,
                terminal: finalizeReadiness.terminal,
                terminalMissingScore: finalizeReadiness.terminalMissingScore,
                open: finalizeReadiness.open,
                duplicateIdCount: finalizeReadiness.duplicateIdCount,
                safeToFinalizeStats: finalizeReadiness.safeToFinalizeStats,
                openByStatus: finalizeReadiness.openByStatus,
                openByLeague: finalizeReadiness.openByLeague
              }
            : null
        };

        indexesRebuild = {
          ok: false,
          skipped: true,
          reason: historyAppend.ok ? "unsafe_finalization_readiness" : historyAppend.reason,
          dayKey: finalizeDayKey
        };

        console.warn("[daily-cycle] history-append:skipped", historyAppend);
        console.warn("[daily-cycle] indexes-rebuild:skipped", indexesRebuild);
      }
    }

    // Cross-day provider reschedule convergence: when the exact same Flashscore
    // match identity reappears on a later day and that later occurrence has
    // source-bound verified-final truth, mark ONLY the stale old occurrence as
    // postponed. Scores are never copied backward. This runs before the D-1..D-7
    // history catch-up so stale scheduled duplicates cannot keep recent truth open.
    console.log("[daily-cycle] cross-day-verified-final-supersession:start", {
      dayKey,
      daysBack: 7
    });

    crossDayVerifiedFinalSupersession =
      applyCrossDayVerifiedFinalSupersessionWindow(dayKey, {
        daysBack: 7,
        write: true
      });

    console.log("[daily-cycle] cross-day-verified-final-supersession:done", {
      ok: crossDayVerifiedFinalSupersession?.ok === true,
      dayKey,
      eligibleCount: crossDayVerifiedFinalSupersession?.eligibleCount ?? 0,
      mutationCount: crossDayVerifiedFinalSupersession?.mutationCount ?? 0,
      filesChanged: crossDayVerifiedFinalSupersession?.filesChanged ?? 0,
      rejectedCount: crossDayVerifiedFinalSupersession?.rejectedCount ?? 0
    });

    if (crossDayVerifiedFinalSupersession?.ok !== true) {
      const error = new Error(
        "cross_day_verified_final_supersession_failed"
      );
      error.code = "CROSS_DAY_VERIFIED_FINAL_SUPERSESSION_FAILED";
      error.dayKey = dayKey;
      error.details = crossDayVerifiedFinalSupersession;
      throw error;
    }

    // History catch-up: the append above only ever covers YESTERDAY, and its
    // open===0 gate froze whole days out of the season store forever when a
    // single row never terminalized (2026-07-03/04 were lost this way while
    // their finals sat in league-memory/results). For each recent day: sweep
    // truth finals onto canonical, re-sync, and MERGE what is terminal into
    // the store — appendFinalizedDayToHistory merges by id, so re-running
    // every night is additive: late finals (cross-midnight rows whose result
    // lands under the next day) join on a later pass, and a postponed match
    // can no longer hold a hundred real finals hostage. Gates kept: no
    // terminal row without a score, no duplicate ids — never fabricates.
    historyCatchUp = [];
    for (let back = 1; back <= 7; back++) {
      const day = shiftDay(dayKey, -back);
      try {
        let liveRefresh = null;

        try {
          liveRefresh =
            await runLiveStatusRefreshDay(
              day,
              {
                includeAllOpenStates: true,
                reason:
                  "recent_day_catch_up"
              }
            );
        } catch (error) {
          liveRefresh = {
            ok: false,
            dayKey: day,
            error:
              error?.message ||
              String(error)
          };
        }

        const sweep = applyResultsTruthToCanonicalDay(day);
        syncCanonicalFixturesToJsonDbDay(day);
        let readiness = auditFinalizationReadinessDay(day);

        // History owns its own final-truth convergence. Missing verified-final
        // evidence is refreshed independently of Value. Structural conflicts
        // remain fail-closed and are surfaced in the catch-up diagnostics.
        let historyParity = buildHistoryDayFromTruth(day);
        let historyTruthRefreshAttempted = false;
        let historyTruthRefreshStatus = null;

        if (shouldRefreshVerifiedFinalTruth(historyParity)) {
          historyTruthRefreshAttempted = true;
          const historyTruthRefresh = await refreshVerifiedFinalTruthAllFixtures(
            day,
            `catch-up-history-${day}`,
            -back
          );
          historyTruthRefreshStatus = historyTruthRefresh?.status ?? null;
          historyParity = buildHistoryDayFromTruth(day);
        }

        let verifiedFinalCanonicalConvergence = null;
        let verifiedFinalCanonicalConvergenceAttempted = false;

        if (
          Array.isArray(historyParity?.errors) &&
          historyParity.errors.some(error =>
            error?.reason === "verified_final_canonical_nonterminal"
          )
        ) {
          verifiedFinalCanonicalConvergenceAttempted = true;
          verifiedFinalCanonicalConvergence =
            promoteVerifiedFinalTruthToCanonicalDay(day, { write: true });

          if (verifiedFinalCanonicalConvergence?.ok !== true) {
            throw new Error(
              `verified_final_canonical_convergence_failed:${day}:${verifiedFinalCanonicalConvergence?.reason || "unknown"}`
            );
          }

          if (Number(verifiedFinalCanonicalConvergence?.promotedRows || 0) > 0) {
            syncCanonicalFixturesToJsonDbDay(day);
            readiness = auditFinalizationReadinessDay(day);
          }

          historyParity = buildHistoryDayFromTruth(day);
        }

        const historyParitySummary = summarizeHistoryTruthParity(historyParity);

        // Late-arriving-truth settlement: the finalize resettle above only
        // ever covers YESTERDAY, but a result can land 2+ days after the
        // match (Gap B kept Keflavik's 07-06 final out of the truth store
        // until 07-07's harvest — by then the 07-06 finalize had already
        // run). When this day still has unsettled picks or the sweep just
        // upgraded rows, re-export its snapshot (the verified-results
        // exporter reads deploy-snapshots/<day>/fixtures.json) and re-run
        // settlement. preserveValue keeps the day's frozen picks — only the
        // WIN/LOSS result field can change. Guarded on canonical fixtures
        // still existing so a pruned day can never regress its snapshot.
        let resettled = false;
        const hasValueArtifacts =
          fs.existsSync(resolveDataPath("value-plans", day)) ||
          fs.existsSync(resolveDataPath("value-comparison", `${day}.json`));
        const unresolvedPicks = countUnresolvedComparisonPicks(day);
        if (
          (readiness?.fixtures ?? 0) > 0 &&
          hasValueArtifacts &&
          ((sweep?.rowsUpgraded ?? 0) > 0 || unresolvedPicks === null || unresolvedPicks > 0)
        ) {
          await Promise.resolve(exportDeploySnapshotDay(day, {
            updateLatest: false,
            preserveValue: true
          }));
          await resettleValueDayBounded(day, `catch-up-${day}`, -back);
          resettled = true;
        }

        let append = null;
        if (
          (readiness?.terminal ?? 0) > 0 &&
          (readiness?.terminalMissingScore ?? 0) === 0 &&
          (readiness?.duplicateIdCount ?? 0) === 0 &&
          historyParity?.ok === true
        ) {
          append = await appendFinalizedDayToHistory(day);
        } else if (historyParity && !historyParity.ok) {
          await persistVerifiedHistoryBuild(historyParity, { journalRoot: resolveDataPath("history-recovery-journal") });
        }

        historyCatchUp.push({
          day,
          liveRefreshOk:
            liveRefresh?.ok === true &&
            Number(
              liveRefresh
                ?.failedLeagueCount || 0
            ) === 0,
          liveRefreshChangedRows:
            liveRefresh
              ?.changedRows ?? 0,
          liveRefreshFailedLeagueCount:
            liveRefresh
              ?.failedLeagueCount ?? 0,
          liveRefreshError:
            liveRefresh?.error || null,
          rowsUpgraded: sweep?.rowsUpgraded ?? 0,
          terminal: readiness?.terminal ?? 0,
          open: readiness?.open ?? null,
          unresolvedPicks,
          resettled,
          historyTruthRefreshAttempted,
          historyTruthRefreshStatus,
          verifiedFinalCanonicalConvergenceAttempted,
          verifiedFinalCanonicalConvergenceOk:
            verifiedFinalCanonicalConvergence?.ok ?? null,
          verifiedFinalCanonicalPromotedRows:
            verifiedFinalCanonicalConvergence?.promotedRows ?? 0,
          verifiedFinalCanonicalRejectedRows:
            verifiedFinalCanonicalConvergence?.rejectedRows ?? 0,
          verifiedFinalCanonicalByReason:
            verifiedFinalCanonicalConvergence?.byReason || {},
          historyParity: historyParitySummary,
          appended: !!append?.ok,
          appendedRows: append?.rowsWritten ?? 0,
          historyAppendReason:
            append?.reason ||
            (historyParity?.ok === true ? null : historyParity?.reason || null),
          season: append?.season || null
        });
      } catch (e) {
        historyCatchUp.push({ day, error: String(e?.message || e) });
      }
    }

    if (historyCatchUp.length) {
      console.log("[daily-cycle] history-catch-up:done", historyCatchUp);

      if (historyCatchUp.some(x => x.appended)) {
        try {
          console.log(
            "[daily-cycle] history-report:refresh",
            buildHistoryReport()
          );
        } catch (e) {
          console.warn(
            "[daily-cycle] history-report:refresh-failed",
            String(e?.message || e)
          );
        }

        const catchUpRebuildTargets =
          collectIndexRebuildTargets(
            historyCatchUp
          );

        for (
          const target of
          catchUpRebuildTargets
        ) {
          console.log(
            "[daily-cycle] catch-up-indexes-rebuild:start",
            target
          );

          const rebuild =
            await rebuildIndexesForSeason(
              target.day
            );

          const rebuildResult = {
            ...target,
            ...rebuild
          };

          catchUpIndexesRebuild.push(
            rebuildResult
          );

          if (rebuild?.ok) {
            console.log(
              "[daily-cycle] catch-up-indexes-rebuild:done",
              {
                day: target.day,
                season: rebuild.season,
                ok: true
              }
            );
          } else {
            console.warn(
              "[daily-cycle] catch-up-indexes-rebuild:failed",
              rebuildResult
            );
          }
        }
      }
    }
  }


  // H2H is derived from the complete current-history store. Any history append
  // invalidates its foundation fingerprint. Rebuild when history changed, and
  // self-heal a missing/stale foundation even when no append happened in this run.
  const historyChangedForH2H =
    historyAppend?.ok === true ||
    historyCatchUp.some(row => row?.appended === true);
  const h2hFoundationBefore = validateH2HFoundationSync();
  if (historyChangedForH2H || h2hFoundationBefore?.ok !== true) {
    console.log("[daily-cycle] h2h-foundation-rebuild:start", {
      historyChanged: historyChangedForH2H,
      previousOk: h2hFoundationBefore?.ok === true,
      previousReason: h2hFoundationBefore?.reason || null,
    });
    h2hFoundationRebuild = rebuildH2HFoundationFromCurrentHistory();
    console.log("[daily-cycle] h2h-foundation-rebuild:done", {
      ok: h2hFoundationRebuild?.ok === true,
      artifactCount: h2hFoundationRebuild?.artifactCount ?? 0,
      foundationFingerprint:
        h2hFoundationRebuild?.foundation?.foundationFingerprint || null,
      validationOk: h2hFoundationRebuild?.validation?.ok === true,
    });
  } else {
    h2hFoundationRebuild = {
      ok: true,
      skipped: true,
      reason: "h2h_foundation_current",
      foundationFingerprint:
        h2hFoundationBefore?.artifact?.foundationFingerprint || null,
    };
  }

  // History append/catch-up happens after the first standings build. Rebuild the
  // complete consumer universe against the final history/registry/alias state so
  // a previously-PASS table can never reach the publication gate with stale
  // lineage merely because its league was absent from today's active set.
  const finalFoundationSeason = resolveSeasonFromDay(dayKey);
  console.log("[daily-cycle] final-standings-foundation:start", {
    dayKey,
    season: finalFoundationSeason
  });
  const finalStandingsBuild = await buildStandingsDay(
    dayKey,
    [],
    { season: finalFoundationSeason }
  );
  const finalStandingsAudit = auditStandingsFoundation({
    season: finalFoundationSeason
  });
  console.log("[daily-cycle] final-standings-foundation:done", {
    buildOk: finalStandingsBuild?.ok === true,
    auditOk: finalStandingsAudit?.ok === true,
    leagues: finalStandingsBuild?.leagues ?? 0,
    pass: finalStandingsAudit?.summary?.pass ?? 0,
    gated: finalStandingsAudit?.summary?.gated ?? 0,
    invalid: finalStandingsAudit?.summary?.invalid ?? 0
  });
  if (
    finalStandingsBuild?.ok !== true ||
    finalStandingsAudit?.ok !== true
  ) {
    const error = new Error(
      "final_standings_foundation_not_ready"
    );
    error.code = "FINAL_STANDINGS_FOUNDATION_NOT_READY";
    error.build = finalStandingsBuild;
    error.audit = finalStandingsAudit;
    throw error;
  }

  // The conservative model-priors lineage includes historical truth, aliases and
  // identity decisions. Those inputs can change during this cycle even when the
  // prior-season set did not roll over, so refresh the output and fingerprint only
  // after every history mutation has completed.
  console.log("[daily-cycle] final-model-priors-foundation:start", {
    dayKey,
    season: finalFoundationSeason
  });
  const modelPriorsRebuild = await buildModelPriors({
    targetSeason: finalFoundationSeason
  });
  const modelPriorsFoundation =
    validateModelPriorsFoundationSync(finalFoundationSeason);
  console.log("[daily-cycle] final-model-priors-foundation:done", {
    buildOk: modelPriorsRebuild?.ok === true,
    validationOk: modelPriorsFoundation?.ok === true,
    teamPriors: modelPriorsRebuild?.teamPriors ?? 0,
    leaguePriors: modelPriorsRebuild?.leaguePriors ?? 0,
    foundationFingerprint:
      modelPriorsFoundation?.artifact?.foundationFingerprint || null
  });
  if (
    modelPriorsRebuild?.ok !== true ||
    modelPriorsFoundation?.ok !== true
  ) {
    const error = new Error(
      "final_model_priors_foundation_not_ready"
    );
    error.code = "FINAL_MODEL_PRIORS_FOUNDATION_NOT_READY";
    error.build = modelPriorsRebuild;
    error.validation = modelPriorsFoundation;
    throw error;
  }

  // Recheck after all finalization and derived-input builds, without rebuilding
  // a historical prediction or settlement.
  const finalGlobalHistoryCoverage = auditGlobalHistoryCoverage({dayKey,write:true,phase:'after'});
  const finishedAt = Date.now();

  console.log("[daily-cycle] done", {
    ms: finishedAt - startedAt
  });

  return {
    ok: true,
    dayKey,
    finalizeDayKey,
    detailsRebuild,
    globalHistoryCoverage,
    finalGlobalHistoryCoverage: {status:finalGlobalHistoryCoverage.status,metrics:finalGlobalHistoryCoverage.metrics,fullCoverageCertified:false},
    startedAt,
    finishedAt,
    ms: finishedAt - startedAt,
    canonicalFixturesSync,
    fixtureAcquisitionReadiness,
    discoveryWindow,
    activeLeagues,
    monitor,
    standingsBuild,
    teamGeoSeeds,
    teamGeoBuild,
    detailsBuild,
    playerUsageWorkset,
    playerUsageDeterministicCandidates,
    playerUsageAiCandidateReview,
    playerUsageAiCandidatePromotion,
    playerUsageManualValidation,
    playerUsageSeeds,
    playerUsageManualDrafts,
    playerUsageResearchTasks,
    playerUsageManualImport,
    playerUsageResearchRun,
    playerUsageDetailsRefresh,
    teamNewsWorkset,
    teamNewsSeedValidation,
    teamNewsSeeds,
    teamNewsResearchTasks,
    teamNewsResearchRun,
    teamNewsResearchReview,
    teamNewsBuild,
    valueBuild,
    valueCoverageReport,
    valueSettlementReport,
    valueSettlementSummary,
    valueSettlementStatistics,
    finalizeReadiness,
    finalDetailsSync,
    deploySnapshot,
    finalizedDeploySnapshot,
    finalizeValueBuild,
    finalize,
    historyAppend,
    crossDayVerifiedFinalSupersession,
    indexesRebuild,
    catchUpIndexesRebuild,
    h2hFoundationRebuild,
    finalStandingsBuild,
    finalStandingsAudit,
    modelPriorsRebuild,
    modelPriorsFoundation
  };
}

export function parseDailyCycleCliArgs(argv = []) {
  const args = Array.isArray(argv) ? argv : [];
  const out = {
    dayKey: athensDayKey()
  };

  for (let i = 0; i < args.length; i += 1) {
    const arg = String(args[i] || "").trim();

    if (!arg) continue;

    if ((arg === "--date" || arg === "--day" || arg === "--dayKey") && args[i + 1]) {
      out.dayKey = String(args[++i] || "").trim();
      continue;
    }

    if (/^\d{4}-\d{2}-\d{2}$/.test(arg)) {
      out.dayKey = arg;
      continue;
    }
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(out.dayKey || ""))) {
    throw new Error(`invalid daily-cycle dayKey: ${out.dayKey}`);
  }

  return out;
}
const { pathToFileURL } = await import("node:url");

const entryUrl = globalThis.process?.argv?.[1]
  ? pathToFileURL(globalThis.process.argv[1]).href
  : null;

if (entryUrl === import.meta.url) {
  const cliOptions = parseDailyCycleCliArgs(globalThis.process?.argv?.slice(2) || []);

  try {
    const result = await runDailyCycle({
      dayKey: cliOptions.dayKey
    });

    console.log("[daily-cycle] cli:done", {
      ok: result?.ok,
      dayKey: result?.dayKey,
      ms: result?.ms,
      teamGeoAppliedCount: result?.teamGeoSeeds?.appliedCount ?? 0,
      teamGeoMissingCount: result?.teamGeoSeeds?.after?.missingCount ?? 0,
      teamGeoExistingCount: result?.teamGeoBuild?.existingCount ?? 0,
      teamGeoCoveragePct: result?.teamGeoBuild?.coveragePct ?? 0,
      playerUsageDeterministicCandidateWrittenCount: result?.playerUsageDeterministicCandidates?.candidateWrittenCount ?? 0,
      playerUsageDeterministicCandidateReadyCount: result?.playerUsageDeterministicCandidates?.candidateReadyCount ?? 0,
      playerUsageAiCandidateReviewCount: result?.playerUsageAiCandidateReview?.candidateCount ?? 0,
      playerUsageAiCandidateNeedsReviewCount: result?.playerUsageAiCandidateReview?.needsReviewCount ?? 0,
      playerUsageAiCandidateReadyForPromotionCount: result?.playerUsageAiCandidateReview?.approvedReadyForPromotionCount ?? 0,
      playerUsageAiCandidatePromotedCount: result?.playerUsageAiCandidatePromotion?.promotedCount ?? 0,
      playerUsageAiCandidateReviewRequiredCount: result?.playerUsageAiCandidatePromotion?.reviewRequiredCount ?? 0,
      playerUsageManualAcceptedCount: result?.playerUsageManualValidation?.acceptedCount ?? 0,
      playerUsageManualRejectedCount: result?.playerUsageManualValidation?.rejectedCount ?? 0,
      playerUsageSeedWriteCount: result?.playerUsageSeeds?.canonicalWriteCount ?? 0,
      playerUsageManualDraftCount: result?.playerUsageManualDrafts?.draftCount ?? 0,
      playerUsageManualImportCount: result?.playerUsageManualImport?.importedCount ?? 0,
      playerUsageTaskCount: result?.playerUsageResearchTasks?.taskCount ?? 0,
      playerUsageCanonicalWriteCount: result?.playerUsageResearchRun?.canonicalWriteCount ?? 0,
      playerUsageUnresolvedCount: result?.playerUsageResearchRun?.unresolvedPlayerUsageCount ?? 0,
      teamNewsSeedAcceptedCount: result?.teamNewsSeedValidation?.acceptedCount ?? 0,
      teamNewsSeedRejectedCount: result?.teamNewsSeedValidation?.rejectedCount ?? 0,
      teamNewsSeedWriteCount: result?.teamNewsSeeds?.canonicalWriteCount ?? 0,
      teamNewsResearchTaskCount: result?.teamNewsResearchRun?.taskCount ?? 0,
      teamNewsAcceptedCandidateCount: result?.teamNewsResearchRun?.acceptedCandidateCount ?? 0,
      teamNewsCanonicalWriteCount: result?.teamNewsResearchRun?.canonicalWriteCount ?? 0,
      teamNewsResearchCandidateOnly: result?.teamNewsResearchRun?.candidateOnly === true,
      teamNewsReviewRowCount: result?.teamNewsResearchReview?.reviewRowCount ?? 0,
      teamNewsNeedsReviewCount: result?.teamNewsResearchReview?.needsReviewCount ?? 0,
      teamNewsReadyForPromotionCount: result?.teamNewsResearchReview?.approvedReadyForPromotionCount ?? 0,
      teamNewsPromotableCount: result?.teamNewsResearchReview?.promotableCount ?? 0,
      valueCount: result?.valueBuild?.count ?? 0,
      valueCoverageReturnedCount: result?.valueCoverageReport?.counts?.valueReturned ?? 0,
      valueCoverageNullCount: result?.valueCoverageReport?.counts?.valueNull ?? 0,
      valueCoverageMinimumSampleNullCount: result?.valueCoverageReport?.counts?.minimumRecentSampleNull ?? 0,
      valueSettlementSummaryOk: result?.valueSettlementSummary?.ok === true,
      valueSettlementSettledRows: result?.valueSettlementSummary?.summary?.settledRows ?? 0,
      valueSettlementWinRows: result?.valueSettlementSummary?.summary?.winRows ?? 0,
      valueSettlementLossRows: result?.valueSettlementSummary?.summary?.lossRows ?? 0,
      valueSettlementStatisticsWinRate: result?.valueSettlementStatistics?.summary?.winRate ?? null,
      valueSettlementValueWrites: false,
      snapshotHash: result?.deploySnapshot?.hash || null,
      snapshotDetailsCount: result?.deploySnapshot?.counts?.details ?? 0
    });
  } catch (error) {
    console.error("[daily-cycle] cli:fatal", error);
    globalThis.process.exitCode = 1;
  }
}
