import { retainCertifiedKickoff } from "../core/exact-provider-kickoff-evidence.js";
import fs from "fs";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { readPrematchFinalForm } from "../core/prematch-verified-final-form.js";
import { planVerifiedProviderFixtureBindings } from "../core/plan-verified-provider-fixture-bindings.js";
import path from "path";
import { fileURLToPath } from "url";
import { ESPN_BASE, LEAGUE_SEEDS, leagueName } from "../config.js";
import { LEAGUES_BY_SLUG } from "../../workers/_shared/leagues-coverage.js";
import { isInSeason } from "../source-discovery/season-calendar.js";
import { isDisabledLeague } from "../source-discovery/disabled-leagues.js";
import { getFixtureAdapters, getFixtureProviderPlan } from "../adapters/registry.js";
import { normalizeFixture } from "../core/normalize.js";
import {
  MATCH_STATE_CLASS,
  classifyMatchState,
  isPreKickoffNonPlayed,
  isVerifiedFinalVetoState,
  sanitizePreKickoffNonPlayed
} from "../core/non-played-state.js";
import { buildCanonicalId } from "../core/canonical-id.js";
import { canonicalEspnLeagueSlug } from "../core/espn-league-identity.js";
import { dedupeLeagueDayFixtures } from "../core/fixture-dedup.js";
import {
  applyProductionIdentityMembershipGate,
  repositoryFixtureIdForRow
} from "../core/day-fixture-universe.js";
import { getProductionIdentityResolver } from "../core/production-identity-resolver-runtime.js";
import { registerMatch, getRecoveryRegistryEntries, parseRecoveryRegistry, planRecoveryRegistryBatch, recoveryProviderBindings } from "../storage/canonical-match-registry.js";
import { createRecoveryBindingJournal } from "../storage/recovery-binding-journal.js";
import { shiftDay, athensDayKey } from "../core/daykey.js";
import { resolveDataPath, ensureDir } from "../storage/data-root.js";
import { refreshValueArtifactsDay } from "./refresh-value-artifacts-day.js";
import {
  buildAndWriteDailyLeagueAdmission,
  effectiveLeagueSeedsForDay
} from "../core/daily-league-admission.js";

function parseArgs(argv = process.argv.slice(2)) {
  const out = {
    dayKey: athensDayKey(),
    chunkSize: Number(process.env.FIXTURE_ACQ_CHUNK_SIZE || 12),
    daysBack: Number(process.env.FIXTURE_ACQ_DAYS_BACK || 1),
    daysForward: Number(process.env.FIXTURE_ACQ_DAYS_FORWARD || 14),
    reset: false,
    fullPass: false,
    refreshDownstreamAfterCanonicalChange: null
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = String(argv[i] || "").trim();

    if (arg === "--reset") {
      out.reset = true;
      continue;
    }

    if (arg === "--full-pass") {
      out.fullPass = true;
      continue;
    }

    if (arg === "--refresh-downstream") {
      out.refreshDownstreamAfterCanonicalChange = true;
      continue;
    }

    if (arg === "--no-refresh-downstream") {
      out.refreshDownstreamAfterCanonicalChange = false;
      continue;
    }

    if (arg === "--day" && argv[i + 1]) {
      out.dayKey = String(argv[++i]).trim();
      continue;
    }

    if (arg === "--chunk-size" && argv[i + 1]) {
      out.chunkSize = Number(argv[++i]);
      continue;
    }

    if (arg === "--days-back" && argv[i + 1]) {
      out.daysBack = Number(argv[++i]);
      continue;
    }

    if (arg === "--days-forward" && argv[i + 1]) {
      out.daysForward = Number(argv[++i]);
      continue;
    }

    if (/^\d{4}-\d{2}-\d{2}$/.test(arg)) {
      out.dayKey = arg;
      continue;
    }
  }

  out.chunkSize = Number.isFinite(out.chunkSize) && out.chunkSize > 0
    ? Math.floor(out.chunkSize)
    : 12;

  out.daysBack = Number.isFinite(out.daysBack) && out.daysBack >= 0
    ? Math.floor(out.daysBack)
    : 1;

  out.daysForward = Number.isFinite(out.daysForward) && out.daysForward >= 0
    ? Math.floor(out.daysForward)
    : 14;

  return out;
}

function readJson(file, fallback = null) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(value, null, 2), "utf8");
}

function statePath() {
  return resolveDataPath("ingest-state", "league-cursor.json");
}

function readState() {
  return readJson(statePath(), {
    cursor: 0,
    updatedAt: null,
    lastRun: null
  });
}

function writeState(state) {
  writeJson(statePath(), state);
}

function buildDateWindow(dayKey, daysBack, daysForward) {
  const days = [];

  for (let offset = -daysBack; offset <= daysForward; offset++) {
    days.push(shiftDay(dayKey, offset));
  }

  return days;
}

function inSeasonForWindow(slug, dateWindow) {
  const meta = LEAGUES_BY_SLUG[slug] || {};
  return dateWindow.some(d => {
    const date = new Date(d + "T12:00:00Z");
    return isInSeason(slug, meta, date).inSeason;
  });
}

// Leagues with a real fixture signal in the expected-matches store for any day
// in the window. The season calendar is a heuristic default filter, not an
// absolute cutter: a recorded scheduled match beats an "out of season" guess
// (e.g. gab.1/mwi.1/zim.1 playing while the calendar considers them idle).
function expectedLeagueSlugsForWindow(dateWindow) {
  const slugs = new Set();

  for (const day of Array.isArray(dateWindow) ? dateWindow : []) {
    const record = readJson(resolveDataPath("expected-matches", `${day}.json`), null);
    const matches = Array.isArray(record?.matches) ? record.matches : [];

    for (const match of matches) {
      const slug = String(match?.leagueSlug || "").trim();
      if (slug && !isDisabledLeague(slug)) slugs.add(slug);
    }
  }

  return slugs;
}

function resultRowsFromPayload(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;

  for (const key of ["matches", "results", "fixtures", "rows", "items"]) {
    if (Array.isArray(payload?.[key])) return payload[key];
  }

  return [];
}

function fixtureTimeMs(row) {
  if (Number.isFinite(Number(row?.kickoff_ms))) {
    return Number(row.kickoff_ms);
  }

  for (const key of ["dayKey", "kickoff", "kickoffUtc", "date", "playedAt"]) {
    const value = row?.[key];
    if (!value) continue;

    const text = String(value);
    const ms = /^\d{4}-\d{2}-\d{2}$/.test(text)
      ? Date.parse(text + "T12:00:00Z")
      : Date.parse(text);

    if (Number.isFinite(ms)) return ms;
  }

  return NaN;
}

function looksLikePlayedResult(row) {
  if (isVerifiedFinalVetoState(row)) return false;
  const status = String(row?.status || row?.rawStatus || "").toUpperCase();
  if (status === "FT" || status === "AET" || status === "PEN" || status === "FINISHED") return true;

  return Number.isFinite(Number(row?.scoreHome)) && Number.isFinite(Number(row?.scoreAway));
}

function recentHistoryEvidenceForSlug(slug, dateWindow, lookbackDays = 45) {
  const days = Array.isArray(dateWindow) ? dateWindow : [];
  const dayTimes = days
    .map(day => Date.parse(String(day) + "T12:00:00Z"))
    .filter(Number.isFinite);

  if (!dayTimes.length) return null;

  const lowerBound = Math.min(...dayTimes) - lookbackDays * 24 * 60 * 60 * 1000;
  const upperBound = Math.max(...dayTimes) + 24 * 60 * 60 * 1000;

  const files = [];

  const historyDir = resolveDataPath("history-archive", slug);
  if (fs.existsSync(historyDir)) {
    for (const file of fs.readdirSync(historyDir).filter(x => x.endsWith(".json"))) {
      files.push({ file: path.join(historyDir, file), source: "history-archive" });
    }
  }

  const memoryFile = resolveDataPath("league-memory", "results", `${slug}.json`);
  if (fs.existsSync(memoryFile)) {
    files.push({ file: memoryFile, source: "league-memory-results" });
  }

  let latest = null;
  let rowsChecked = 0;

  for (const entry of files) {
    const payload = readJson(entry.file, null);
    const rows = resultRowsFromPayload(payload);
    rowsChecked += rows.length;

    for (const row of rows) {
      if (!looksLikePlayedResult(row)) continue;

      const ms = fixtureTimeMs(row);
      if (!Number.isFinite(ms)) continue;
      if (ms < lowerBound || ms > upperBound) continue;

      if (!latest || ms > latest.ms) {
        latest = {
          ms,
          source: entry.source,
          file: entry.file,
          homeTeam: row?.homeTeam || row?.home || null,
          awayTeam: row?.awayTeam || row?.away || null,
          status: row?.status || row?.rawStatus || null,
          scoreHome: row?.scoreHome ?? null,
          scoreAway: row?.scoreAway ?? null
        };
      }
    }
  }

  if (!latest) return null;

  return {
    slug,
    reason: "recent_history_activity",
    lookbackDays,
    rowsChecked,
    lastActivityDay: new Date(latest.ms).toISOString().slice(0, 10),
    source: latest.source,
    sample: {
      homeTeam: latest.homeTeam,
      awayTeam: latest.awayTeam,
      status: latest.status,
      scoreHome: latest.scoreHome,
      scoreAway: latest.scoreAway
    }
  };
}

function selectLeagueChunk({
  cursor,
  chunkSize,
  dateWindow,
  effectiveSeeds = LEAGUE_SEEDS
}) {
  const rawSeeds = Array.isArray(effectiveSeeds)
    ? effectiveSeeds
        .map(x => String(x || "").trim())
        .filter(Boolean)
    : [];

  const disabledSeeds = rawSeeds.filter(slug => isDisabledLeague(slug));
  const allSeeds = rawSeeds.filter(slug => !isDisabledLeague(slug));

  // Filter to leagues that are in-season for at least one date in the window.
  // This prevents querying off-season leagues (e.g. Premier League in June).
  // Exceptions:
  //  - leagues with recorded expected matches stay in even when the
  //    season calendar disagrees;
  //  - leagues with recent played history/results stay in as season-calendar
  //    false-negative candidates, then provider fetch confirms or rejects them.
  const expectedSlugs = dateWindow && dateWindow.length
    ? expectedLeagueSlugsForWindow(dateWindow)
    : new Set();

  const seasonOverrides = [];
  const seasonOverrideReasons = {};
  const recentHistorySeasonOverrides = {};
  const outOfSeasonExcluded = [];

  const seeds = dateWindow && dateWindow.length
    ? allSeeds.filter(slug => {
        if (inSeasonForWindow(slug, dateWindow)) return true;

        if (expectedSlugs.has(slug)) {
          seasonOverrides.push(slug);
          seasonOverrideReasons[slug] = "expected_matches";
          return true;
        }

        const evidence = recentHistoryEvidenceForSlug(slug, dateWindow);
        if (evidence) {
          seasonOverrides.push(slug);
          seasonOverrideReasons[slug] = "recent_history_activity";
          recentHistorySeasonOverrides[slug] = evidence;
          return true;
        }

        outOfSeasonExcluded.push(slug);
        return false;
      })
    : allSeeds;

  const selectionDiagnostics = {
    rawSeedCount: rawSeeds.length,
    disabledSeedCount: disabledSeeds.length,
    disabledSeeds,
    activeSeedCount: allSeeds.length,
    selectedSeedCount: seeds.length,
    expectedSeasonOverrideCount: Object.values(seasonOverrideReasons).filter(x => x === "expected_matches").length,
    recentHistorySeasonOverrideCount: Object.keys(recentHistorySeasonOverrides).length,
    seasonOverrideReasons,
    recentHistorySeasonOverrides,
    outOfSeasonExcludedCount: outOfSeasonExcluded.length,
    outOfSeasonExcludedSample: outOfSeasonExcluded.slice(0, 80)
  };

  if (seeds.length === 0) {
    return {
      seeds,
      allSeeds,
      seasonOverrides,
      selectionDiagnostics,
      selected: [],
      startCursor: 0,
      nextCursor: 0
    };
  }

  const startCursor = ((Number(cursor || 0) % seeds.length) + seeds.length) % seeds.length;
  const selected = [];

  for (let i = 0; i < Math.min(chunkSize, seeds.length); i++) {
    selected.push(seeds[(startCursor + i) % seeds.length]);
  }

  const nextCursor = (startCursor + selected.length) % seeds.length;

  return {
    seeds,
    allSeeds,
    seasonOverrides,
    selectionDiagnostics,
    selected,
    startCursor,
    nextCursor
  };
}

function stableFixtureId(row) {
  if (!row || typeof row !== "object") return "";

  const source = String(
    row?.source ||
    row?.provider ||
    row?.adapterId ||
    ""
  ).trim().toLowerCase();

  const providerId = String(
    row?.sourceMatchId ||
    row?.sourceId ||
    row?.providerMatchId ||
    row?.matchId ||
    row?.id ||
    ""
  ).trim();

  // Source-scoped provider identity is the primary external identity.
  // Canonical IDs can legitimately change after team/day-key correction.
  if (source && providerId) {
    return `provider:${source}:${providerId}`;
  }

  const canonicalId = String(row?.canonicalId || "").trim();
  if (canonicalId) return `canonical:${canonicalId}`;

  const matchKey = String(row?.matchKey || "").trim();
  if (matchKey) return `match-key:${matchKey}`;

  const legacyUnscopedId = String(
    row?.matchId ||
    row?.id ||
    row?.sourceMatchId ||
    row?.sourceId ||
    row?.providerMatchId ||
    ""
  ).trim();

  return legacyUnscopedId
    ? `legacy-unscoped:${legacyUnscopedId}`
    : "";
}

function canonicalLeagueFile(dayKey, slug) {
  return resolveDataPath("canonical-fixtures", dayKey, `${slug}.json`);
}

// Whole-day recovery reads are strict: an unreadable league file cannot be
// treated as absent identity evidence. Read all league files, not only seeds.
export function readRecoveryCanonicalDayRows(dayKey) {
  const dir = resolveDataPath("canonical-fixtures", dayKey);
  let files;
  try { files = fs.readdirSync(dir).filter(name => name.endsWith(".json")).sort(); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
  const rows = [];
  for (const file of files) {
    const payload = JSON.parse(fs.readFileSync(path.join(dir,file),"utf8"));
    const slug = file.slice(0,-5);
    if (!Array.isArray(payload?.fixtures) || payload.dayKey !== dayKey || payload.leagueSlug !== slug ||
        payload.fixtures.some(row => !row || row.dayKey !== dayKey || row.leagueSlug !== slug)) {
      throw Error("coverage_canonical_day_invalid:" + file);
    }
    rows.push(...payload.fixtures);
  }
  return rows;
}

function readCanonicalLeague(dayKey, slug) {
  const file = canonicalLeagueFile(dayKey, slug);
  const payload = readJson(file, null);

  if (!payload || !Array.isArray(payload.fixtures)) {
    return {
      dayKey,
      leagueSlug: slug,
      leagueName: leagueName(slug),
      updatedAt: null,
      count: 0,
      fixtures: []
    };
  }

  return payload;
}

export function assertCanonicalMergeInput(current,expected){
  if(JSON.stringify(current)!==JSON.stringify(expected))throw Error("canonical_acquisition_merge_input_drift");
}

function writeCanonicalLeague(dayKey, slug, fixtures, meta = {}, expectedCurrent) {
  if (isDisabledLeague(slug)) {
    console.log("[fixture-acquisition] disabled_league_write_suppressed", { dayKey, slug });
    return readCanonicalLeague(dayKey, slug);
  }

  // Collapse cross-source duplicates (same real match under two canonical IDs
  // because providers spell the teams differently) before persisting.
  const identityResolver =
    getProductionIdentityResolver();

  const deduped = dedupeLeagueDayFixtures(fixtures, {
    slug,
    identityResolver
  });
  if (deduped.removed.length) {
    console.log("[fixture-acquisition] cross_source_duplicates_merged", {
      dayKey,
      slug,
      merged: deduped.removed
    });
  }

  // Identity-lineage suppression is separate from cross-source deduplication.
  // Use the existing production membership gate for the decision, but persist
  // original deduped rows so this narrow write-path fix does not convert a
  // read-time identity overlay into canonical source-truth mutation.
  const membershipGate =
    applyProductionIdentityMembershipGate(
      deduped.rows,
      { resolver: identityResolver }
    );

  if (
    membershipGate.diagnostics
      .suppressedWithoutRetainedTarget > 0
  ) {
    throw new Error(
      `canonical_acquisition_suppressed_without_retained_target:${membershipGate.diagnostics.suppressedWithoutTargetFixtureIds.join(",")}`
    );
  }

  const allowedRepositoryFixtureIds =
    new Set(
      membershipGate.rows
        .map(row =>
          repositoryFixtureIdForRow(row)
        )
        .filter(Boolean)
    );

  const membershipFilteredRows =
    deduped.rows.filter(row => {
      const repositoryFixtureId =
        repositoryFixtureIdForRow(row);

      return (
        !repositoryFixtureId ||
        allowedRepositoryFixtureIds.has(
          repositoryFixtureId
        )
      );
    });

  if (
    membershipFilteredRows.length !==
    membershipGate.rows.length
  ) {
    throw new Error(
      "canonical_acquisition_membership_filter_cardinality_mismatch"
    );
  }

  if (
    membershipGate.diagnostics
      .managedSuppressedRows > 0
  ) {
    console.log(
      "[fixture-acquisition] production_identity_membership_suppressed",
      {
        dayKey,
        slug,
        diagnostics: membershipGate.diagnostics
      }
    );
  }

  const cleanFixtures = membershipFilteredRows
    .filter(Boolean)
    .map(row => sanitizePreKickoffNonPlayed(row))
    .sort((a, b) => {
      const ka = String(a?.kickoffUtc || "");
      const kb = String(b?.kickoffUtc || "");
      if (ka !== kb) return ka.localeCompare(kb);
      return String(a?.matchId || "").localeCompare(String(b?.matchId || ""));
    });

  const payload = {
    dayKey,
    leagueSlug: slug,
    leagueName: leagueName(slug),
    updatedAt: new Date().toISOString(),
    count: cleanFixtures.length,
    sourceMeta: meta,
    fixtures: cleanFixtures
  };

  return createRecoveryBindingJournal().withWriteAdmission(dayKey,()=>{
    if(!expectedCurrent)throw Error("canonical_acquisition_merge_input_required");
    // Strictly re-read the input inside the same lock as the replacement.
    const file=canonicalLeagueFile(dayKey,slug);
    let actual;
    try{actual=JSON.parse(fs.readFileSync(file,"utf8"));}
    catch(error){if(error.code!=="ENOENT")throw error;actual=readCanonicalLeague(dayKey,slug);}
    assertCanonicalMergeInput(actual,expectedCurrent);
    writeJson(file, payload);
    return payload;
  });
}

const EXPLICIT_FINAL_STATUS_TOKENS = new Set([
  "FT",
  "FINAL",
  "FULL_TIME",
  "STATUS_FINAL",
  "STATUS_FULL_TIME",
  "STATUS_FINAL_AET",
  "STATUS_FINAL_PEN",
  "STATUS_AET",
  "STATUS_PEN",
  "AET",
  "PEN",
  "AFTER_EXTRA_TIME",
  "AFTER_PENALTIES"
]);

function hasExplicitFinalStatus(row) {
  return [
    row?.status,
    row?.statusType,
    row?.rawStatus,
    row?.sourceStatus,
    row?.sourceStatusType
  ]
    .map(value => String(value || "").trim().toUpperCase())
    .filter(Boolean)
    .some(value => EXPLICIT_FINAL_STATUS_TOKENS.has(value));
}

function explicitFinalBundle(row) {
  if (!hasExplicitFinalStatus(row)) return null;

  const status = String(row?.status || "").trim().toUpperCase();
  const rawStatus = String(row?.rawStatus || "").trim().toUpperCase();
  const statusType = String(row?.statusType || "").trim().toUpperCase();

  const bundle = {
    status: EXPLICIT_FINAL_STATUS_TOKENS.has(status) ? row.status : "FT",
    rawStatus: EXPLICIT_FINAL_STATUS_TOKENS.has(rawStatus) ? row.rawStatus : "STATUS_FINAL",
    statusType: EXPLICIT_FINAL_STATUS_TOKENS.has(statusType) ? row.statusType : "STATUS_FINAL",
    minute: row?.minute || "FT"
  };

  for (const key of ["scoreHome", "scoreAway", "penalties", "decidedBy"]) {
    if (row?.[key] !== null && row?.[key] !== undefined && row?.[key] !== "") {
      bundle[key] = row[key];
    }
  }

  return bundle;
}

function hasEvidenceBackedCanonicalNonPlayed(row) {
  if (!isPreKickoffNonPlayed(row)) return false;

  return [
    row?.statusEvidence,
    row?.statusCorrection,
    row?.nonPlayedStateEvidence
  ].some(value =>
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length > 0
  );
}

function preserveCanonicalNonPlayedTruth(merged, previous) {
  const out = { ...merged };

  for (const key of [
    "status",
    "rawStatus",
    "statusType",
    "sourceStatus",
    "sourceStatusType",
    "operationalState",
    "normalizedStatus",
    "nonPlayedState",
    "stateClass",
    "nonPlayedKind",
    "isNonPlayed",
    "isPreKickoffNonPlayed",
    "terminal",
    "statusEvidence",
    "statusCorrection",
    "nonPlayedStateEvidence"
  ]) {
    if (Object.prototype.hasOwnProperty.call(previous, key)) {
      out[key] = previous[key];
    }
  }

  out.scoreHome = null;
  out.scoreAway = null;
  if (Object.prototype.hasOwnProperty.call(out, "homeScore")) out.homeScore = null;
  if (Object.prototype.hasOwnProperty.call(out, "awayScore")) out.awayScore = null;
  out.minute = null;
  out.penalties = null;
  out.decidedBy = null;
  out.isDisplayFinal = false;

  return out;
}

function mergeCanonicalFixturesBase(existing, incoming) {
  const map = new Map();

  function meaningful(value) {
    return value !== null && value !== undefined && value !== "";
  }

  function mergeRow(previous, next) {
    if (!previous) return next;
    if (!next) return previous;

    const merged = { ...previous, ...next };
    if (previous.providerIds || next.providerIds) {
      // A provider refresh owns only its namespace; it cannot erase a verified
      // fixture binding retained from another independent provider.
      merged.providerIds = { ...previous.providerIds, ...next.providerIds };
    }
    // Conflicting native identity evidence must not silently replace a prior ID.
    const providers = new Set([
      ...Object.keys(previous.providerTeamIds || {}),
      ...Object.keys(next.providerTeamIds || {})
    ]);
    const conflictingProviderTeamIds = [...providers].some(provider => {
      const oldIds = previous.providerTeamIds?.[provider];
      const newIds = next.providerTeamIds?.[provider];
      return oldIds && newIds && (oldIds.home !== newIds.home || oldIds.away !== newIds.away);
    });
    if (providers.size) merged.providerTeamIds = {
      ...previous.providerTeamIds, ...next.providerTeamIds
    };
    if (previous.providerTeamIdentityConflict || next.providerTeamIdentityConflict ||
        conflictingProviderTeamIds) {
      delete merged.providerTeamIds;
      merged.providerTeamIdentityConflict = true;
    }


    for (const key of [
      "scoreHome",
      "scoreAway",
      "penalties",
      "decidedBy",
      "status",
      "rawStatus",
      "minute",
      "venue",
      "kickoffUtc",
      "homeTeam",
      "awayTeam",
      "leagueSlug",
      "leagueName",
      "dayKey",
      "source",
      "sourceId",
      "sourceMatchId"
    ]) {
      if (meaningful(next[key])) {
        merged[key] = next[key];
      } else if (meaningful(previous[key])) {
        merged[key] = previous[key];
      }
    }

    const previousFinal = explicitFinalBundle(previous);
    const nextFinal = explicitFinalBundle(next);
    const preservePreviousNonPlayed =
      hasEvidenceBackedCanonicalNonPlayed(previous) &&
      classifyMatchState(next) === MATCH_STATE_CLASS.PRE_KICKOFF_SCHEDULED;

    if (nextFinal) {
      Object.assign(merged, nextFinal);
    } else if (previousFinal) {
      Object.assign(merged, previousFinal);
    } else if (preservePreviousNonPlayed) {
      Object.assign(
        merged,
        preserveCanonicalNonPlayedTruth(merged, previous)
      );
    }

    merged.firstSeenAt = previous.firstSeenAt || next.firstSeenAt || new Date().toISOString();
    merged.lastSeenAt = next.lastSeenAt || previous.lastSeenAt || new Date().toISOString();

    return retainCertifiedKickoff(previous, merged);
  }

  for (const row of existing || []) {
    const id = stableFixtureId(row);
    if (!id) continue;
    map.set(id, row);
  }

  for (const row of incoming || []) {
    const id = stableFixtureId(row);
    if (!id) continue;
    map.set(id, mergeRow(map.get(id), row));
  }

  return [...map.values()];
}

function canonicalMergeIdentityKeys(row) {
  if (!row || typeof row !== "object") return [];

  const keys = [];
  const canonicalId = String(row?.canonicalId || "").trim();

  if (canonicalId) {
    keys.push(`canonical:${canonicalId}`);
  }

  for (const value of Array.isArray(row?.canonicalAliases)
    ? row.canonicalAliases
    : []) {
    const aliasId = String(value ?? "").trim();
    if (aliasId) keys.push(`canonical:${aliasId}`);
  }

  const source = String(
    row?.source ||
    row?.provider ||
    row?.adapterId ||
    ""
  ).trim().toLowerCase();

  if (source) {
    for (const value of [
      row?.sourceMatchId,
      row?.sourceId,
      row?.providerMatchId,
      row?.matchId,
      row?.id
    ]) {
      const providerId = String(value ?? "").trim();
      if (providerId && providerId !== canonicalId) {
        keys.push(`provider:${source}:${providerId}`);
      }
    }
  }

  if (
    row?.providerIds &&
    typeof row.providerIds === "object" &&
    !Array.isArray(row.providerIds)
  ) {
    for (const [provider, value] of Object.entries(row.providerIds)) {
      const providerName = String(provider || "").trim().toLowerCase();
      const providerId = String(value ?? "").trim();
      if (providerName && providerId) {
        keys.push(`provider:${providerName}:${providerId}`);
      }
    }
  }

  if (!keys.length) {
    const matchKey = String(row?.matchKey || "").trim();
    if (matchKey) {
      keys.push(`match-key:${matchKey}`);
    } else {
      const legacyUnscopedId = String(
        row?.matchId ||
        row?.id ||
        row?.sourceMatchId ||
        row?.sourceId ||
        row?.providerMatchId ||
        ""
      ).trim();

      if (legacyUnscopedId) {
        keys.push(`legacy-unscoped:${legacyUnscopedId}`);
      }
    }
  }

  return [...new Set(keys)];
}

export function mergeCanonicalFixtures(existingFixtures = [], incomingFixtures = []) {
  const existingRows = (
    Array.isArray(existingFixtures)
      ? existingFixtures
      : []
  ).map(row => sanitizePreKickoffNonPlayed(row));

  const incomingRows = (
    Array.isArray(incomingFixtures)
      ? incomingFixtures
      : []
  ).map(row => sanitizePreKickoffNonPlayed(row));

  const incomingNonPlayedByIdentity = new Map();

  for (const row of incomingRows) {
    if (!isPreKickoffNonPlayed(row)) continue;

    for (const identity of canonicalMergeIdentityKeys(row)) {
      if (!incomingNonPlayedByIdentity.has(identity)) {
        incomingNonPlayedByIdentity.set(identity, new Set());
      }
      incomingNonPlayedByIdentity.get(identity).add(row);
    }
  }

  const mergedRows = mergeCanonicalFixturesBase(
    existingRows,
    incomingRows
  );

  return (
    Array.isArray(mergedRows)
      ? mergedRows
      : []
  ).map(row => {
    const candidates = new Set();

    for (const identity of canonicalMergeIdentityKeys(row)) {
      for (const candidate of (
        incomingNonPlayedByIdentity.get(identity) ||
        []
      )) {
        candidates.add(candidate);
      }
    }

    if (candidates.size !== 1) {
      return sanitizePreKickoffNonPlayed(row);
    }

    const [incomingNonPlayed] = candidates;

    return sanitizePreKickoffNonPlayed({
      ...row,
      status:
        incomingNonPlayed.status ??
        row.status,
      rawStatus:
        incomingNonPlayed.rawStatus ??
        row.rawStatus,
      statusType:
        incomingNonPlayed.statusType ??
        row.statusType,
      sourceStatus:
        incomingNonPlayed.sourceStatus ??
        row.sourceStatus,
      lastSeenAt:
        incomingNonPlayed.lastSeenAt ??
        row.lastSeenAt,
      scoreHome: null,
      scoreAway: null,
      minute: null,
      penalties: null,
      decidedBy: null,
      isDisplayFinal: false
    });
  });
}

export function serializeFixture(normalized, adapterId, fetchedDayKey, { register = true } = {}) {
  const canonicalId = normalized.canonicalId
    || buildCanonicalId(
        normalized.leagueSlug,
        normalized.homeTeam,
        normalized.awayTeam,
        normalized.dayKey || fetchedDayKey || normalized.kickoffUtc
      );

  if (register && canonicalId && normalized.dayKey) {
    registerMatch(normalized.dayKey, {
      canonicalId,
      leagueSlug: normalized.leagueSlug,
      homeTeam: normalized.homeTeam,
      awayTeam: normalized.awayTeam,
      kickoffUtc: normalized.kickoffUtc,
      source: normalized.source || adapterId,
      sourceId: normalized.sourceId || normalized.sourceMatchId || normalized.matchId
    });
  }

  const source = normalized.source || adapterId;
  const sourceId = normalized.sourceId || normalized.sourceMatchId || normalized.matchId;
  const providerName = String(source || "").trim().toLowerCase();
  const providerId = String(sourceId ?? "").trim();

  return sanitizePreKickoffNonPlayed({
    canonicalId,
    matchId: normalized.matchId,
    matchKey: normalized.matchKey,
    source,
    sourceId,
    sourceMatchId: normalized.sourceMatchId || normalized.sourceId || normalized.matchId,
    ...(providerName && providerId
      ? { providerIds: { [providerName]: providerId } }
      : {}),
    ...(normalized.providerLeagueSlug
      ? { providerLeagueSlug: normalized.providerLeagueSlug }
      : {}),

    leagueSlug: normalized.leagueSlug,
    leagueName: normalized.leagueName,

    dayKey: normalized.dayKey,
    fetchedDayKey,

    kickoffUtc: normalized.kickoffUtc,

    homeTeam: normalized.homeTeam,
    awayTeam: normalized.awayTeam,
    ...(normalized.providerTeamIdentityConflict === true ? { providerTeamIdentityConflict: true } : {}),
    ...(normalized.providerTeamIdentityConflict !== true &&
      ["espn", "flashscore"].includes(providerName) && providerId &&
      normalized.providerTeamIds?.[providerName]?.home &&
      normalized.providerTeamIds?.[providerName]?.away &&
      normalized.providerTeamIds[providerName].home !== normalized.providerTeamIds[providerName].away
      ? { providerTeamIds: { [providerName]: { ...normalized.providerTeamIds[providerName] } } }
      : {}),

    scoreHome: normalized.scoreHome,
    scoreAway: normalized.scoreAway,
    penalties: normalized.penalties || null,
    decidedBy: normalized.decidedBy || null,

    status: normalized.status,
    rawStatus: normalized.rawStatus,
    minute: normalized.minute || null,
    venue: normalized.venue || null,

    firstSeenAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString()
  });
}

function selectAdapterForLeague(slug) {
  const plan = getFixtureProviderPlan(slug);
  const adapters = getFixtureAdapters();

  const primaryId = String(plan?.primary?.id || "").trim();

  const adapter = adapters.find(x =>
    String(x?.id || "").trim() === primaryId &&
    x.isEnabled() &&
    x.supportsLeague(slug)
  ) || null;

  return {
    plan,
    adapter
  };
}

import { missingFlashscoreMembership } from "./plan-coverage-recovery.js";

export function shouldContinueCoverageRecovery({ targetCount, canonicalCount, acceptedTargetRows, missingFlashscoreIds = [] }) {
  if (missingFlashscoreIds.length) return true;
  return Number.isSafeInteger(targetCount) && targetCount > 0
    ? canonicalCount < targetCount
    : acceptedTargetRows === 0;
}

// Existing canonical rows are authoritative for this bounded coverage-only pass.
// Deduplication is used as a collision detector, not as permission to replace truth.
// Guard against conflicting existing ownership in the registry. Never replace
// a provider binding as part of a bounded additive coverage recovery.
export function coverageRegistryCompatible(row, entries) {
  const bindings = recoveryProviderBindings(row);
  if (!row?.canonicalId || !bindings) return false;
  return entries.every(entry => {
    if (entry.canonicalId === row.canonicalId &&
        (entry.dayKey !== row.dayKey || entry.leagueSlug !== row.leagueSlug)) return false;
    for (const [provider,id] of bindings) {
      const bound = entry.providers?.[provider];
      if (entry.canonicalId === row.canonicalId ? bound != null && bound !== id : bound === id) return false;
    }
    return true;
  });
}

// Use only the existing independently verified-final proof and reviewed planner.
// Do not merge status/score/name data from the supplemental observation.
export function planCoverageVerifiedBindings({dayRows, candidates, entries, dayKey, slug, requiredIds, linker, sourceSha, observedAt}) {
  const required = new Set(requiredIds);
  const claims = new Map();
  for (const row of candidates) {
    if (row.source !== "flashscore" || row.dayKey !== dayKey || row.leagueSlug !== slug || !required.has(row.sourceId)) continue;
    const list = claims.get(row.sourceId) || [];
    list.push(row); claims.set(row.sourceId,list);
  }
  const proposals = [], held = new Set();
  for (const [id,list] of claims) {
    const owner = dayRows.filter(r => canonicalMergeIdentityKeys(r).includes("provider:flashscore:"+id) || r.sources?.flashscore?.sourceId === id);
    if (owner.length) { held.add(id); continue; }
    if (list.length !== 1) { held.add(id); continue; }
    const row=list[0], pair=row.providerTeamIds?.flashscore;
    if (!pair || !recoveryProviderBindings(row) || row.hasConflict || row.providerTeamIdentityConflict) { held.add(id); continue; }
    const candidate={providerMatchId:id,leagueSlug:slug,kickoffUtc:row.kickoffUtc,home:row.homeTeam,away:row.awayTeam,homeProviderTeamId:pair.home,awayProviderTeamId:pair.away};
    const matches=dayRows.filter(c=>c.dayKey===dayKey&&c.leagueSlug===slug&&!c.providerIdentityLink&&!c.providerTeamIdentityConflict&&recoveryProviderBindings(c)&&!recoveryProviderBindings(c).has("flashscore")).map(c=>({c,proof:linker(candidate,c)})).filter(x=>x.proof);
    if (matches.length) held.add(id);
    if (matches.length===1) proposals.push({canonicalId:matches[0].c.canonicalId,providerFixtureId:id,leagueSlug:slug,proof:matches[0].proof});
  }
  const audit={schema:"ai-matchlab.r04-existing-verified-provider-binding-audit.v1",policy:"existing_two_original_verified_finals_no_seed_propagation",sourceSha,generatedAt:observedAt,dayKey,discoveryHash:crypto.createHash("sha256").update(JSON.stringify(candidates)).digest("hex"),proposals};
  const proposed=planVerifiedProviderFixtureBindings({canonicalFixtures:dayRows,audit});
  const changes=[], replacements=new Map();
  for(const change of proposed.changes){
    const row=proposed.fixtures.find(r=>r.canonicalId===change.canonicalId);
    if (!coverageRegistryCompatible(row,entries) || dayRows.some(other=>other.canonicalId!==row.canonicalId&&canonicalMergeIdentityKeys(other).includes("provider:flashscore:"+change.providerFixtureId))) continue;
    changes.push(change);replacements.set(row.canonicalId,row);
  }
  return {changes,replacements,held,rejected:proposed.rejected};
}

function persistCoverageVerifiedBindings(dayKey,slug,current,plan) {
  if (!plan.changes.length) return current;
  const file=canonicalLeagueFile(dayKey,slug);
  const original=fs.readFileSync(file);
  const parsed=JSON.parse(original);
  if(JSON.stringify(parsed)!==JSON.stringify(current))throw Error("coverage_binding_input_drift");
  const fixtures=parsed.fixtures.map(row=>plan.replacements.get(row.canonicalId)||row);
  if(fixtures.filter((row,i)=>row!==parsed.fixtures[i]).length!==plan.changes.length)throw Error("coverage_binding_write_set_mismatch");
  const next={...parsed,fixtures};
  const registryFile=resolveDataPath("canonical-registry",dayKey+".json");
  let registryBefore=null;
  try{registryBefore=fs.readFileSync(registryFile);}catch(error){if(error.code!=="ENOENT")throw error;}
  const registry=registryBefore===null?{}:parseRecoveryRegistry(registryBefore.toString("utf8"),dayKey);
  const registryAfter=planRecoveryRegistryBatch(dayKey,[...plan.replacements.values()],registry);
  createRecoveryBindingJournal().commit(dayKey,slug,[original,registryBefore],[Buffer.from(JSON.stringify(next,null,2)),Buffer.from(JSON.stringify(registryAfter,null,2))]);
  return next;
}

export function filterCoverageSupplement(existing, candidates, { slug, identityResolver = null } = {}) {
  const retained = [...existing];
  const additions = [];
  let quarantined = 0;
  for (const candidate of candidates) {
    const keys = new Set(canonicalMergeIdentityKeys(candidate));
    if (!keys.size || retained.some(row => canonicalMergeIdentityKeys(row).some(key => keys.has(key)))) {
      quarantined++;
      continue;
    }
    const pair = dedupeLeagueDayFixtures([...retained, candidate], { slug, identityResolver });
    if (pair.rows.length !== retained.length + 1) {
      quarantined++;
      continue;
    }
    retained.push(candidate);
    additions.push(candidate);
  }
  return { additions, quarantined };
}

async function acquireLeagueDay({ slug, dayKey, allowedDays, targetCount = null, requiredFlashscoreIds = [] }) {
  if (isDisabledLeague(slug)) {
    return {
      slug,
      leagueName: leagueName(slug),
      dayKey,
      providerMode: "disabled",
      providerExecution: "skip",
      provider: null,
      providerAttempts: [],
      ok: true,
      rawEvents: 0,
      normalized: 0,
      accepted: 0,
      writtenByDay: {},
      error: "disabled_league_suppressed"
    };
  }

  const { plan } = selectAdapterForLeague(slug);
  const adapters = getFixtureAdapters();

  const stats = {
    slug,
    leagueName: leagueName(slug),
    dayKey,
    providerMode: plan?.mode || "none",
    providerExecution: plan?.execution || "skip",
    provider: null,
    providerAttempts: [],
    ok: false,
    rawEvents: 0,
    normalized: 0,
    accepted: 0,
    writtenByDay: {},
    error: null
  };

  const plannedProviders = (Array.isArray(plan?.providers) ? plan.providers : [])
    .map(p => adapters.find(x =>
      String(x?.id || "").trim() === String(p?.id || "").trim() &&
      x.isEnabled() &&
      x.supportsLeague(slug)
    ))
    .filter(Boolean);

  if (!plannedProviders.length) {
    stats.error = "no_enabled_adapter_for_league";
    return stats;
  }

  // Normal acquisition retains the first usable provider. Bounded coverage recovery
  // tries the next planned provider only while the exact-day count is deficient.
  const recovery = Number.isSafeInteger(targetCount) && targetCount > 0;
  stats.coverageTarget = recovery ? targetCount : null;
  let usableProvider = false;
  for (const candidate of plannedProviders) {
    let fetchError = null;
    let payload = [];
    try {
      const fetched = await candidate.fetch({ slug, dayKey });
      if (!Array.isArray(fetched)) throw new Error("invalid_provider_payload");
      payload = fetched;
    } catch (err) {
      fetchError = String(err?.message || err);
    }
    const attempt = { provider: candidate.id, rawEvents: payload.length, error: fetchError,
      acceptedTargetRows: 0, quarantinedSupplementRows: 0 };
    stats.providerAttempts.push(attempt);
    stats.rawEvents += payload.length;
    if (fetchError) continue;
    const grouped = new Map();
    for (const event of payload) {
      const normalized = candidate.normalize(event, slug);
      if (!normalized) continue;
      stats.normalized++;
      const fixtureDay = String(normalized.dayKey || "").trim();
      if (!allowedDays.has(fixtureDay)) continue;
      const outputSlug = normalized.leagueSlug || slug;
      if (isDisabledLeague(outputSlug)) continue;
      if (recovery && (fixtureDay !== dayKey || outputSlug !== slug)) continue;
      const key = `${fixtureDay}::${outputSlug}`;
      if (!grouped.has(key)) grouped.set(key, { dayKey: fixtureDay, slug: outputSlug, rows: [] });
      grouped.get(key).rows.push(serializeFixture(normalized, candidate.id, dayKey, { register: !recovery }));
    }
    let acceptedThisProvider = 0;
    for (const group of grouped.values()) {
      let current = readCanonicalLeague(group.dayKey, group.slug);
      let rows = group.rows;
      if (recovery) {
        let entries = getRecoveryRegistryEntries(group.dayKey);
        let dayRows = readRecoveryCanonicalDayRows(group.dayKey);
        if (candidate.id === "flashscore" && requiredFlashscoreIds.length &&
            rows.some(row=>requiredFlashscoreIds.includes(row.sourceId)&&!dayRows.some(r=>canonicalMergeIdentityKeys(r).includes("provider:flashscore:"+row.sourceId))) &&
            current.fixtures.some(row=>row.source==="espn"&&!row.providerIds?.flashscore)) {
          const observedAt=new Date().toISOString();
          const sourceSha=execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim();
          const form=readPrematchFinalForm({},Date.parse(observedAt));
          const bindingPlan=planCoverageVerifiedBindings({dayRows,candidates:rows,entries,dayKey:group.dayKey,slug:group.slug,requiredIds:requiredFlashscoreIds,linker:form.providerIdentityLinker,sourceSha,observedAt});
          current=persistCoverageVerifiedBindings(group.dayKey,group.slug,current,bindingPlan);
          attempt.verifiedProviderBindings=(attempt.verifiedProviderBindings||0)+bindingPlan.changes.length;
          stats.accepted=(stats.accepted||0)+bindingPlan.changes.length;
          acceptedThisProvider+=bindingPlan.changes.length;
          stats.writtenByDay[group.dayKey]=(stats.writtenByDay[group.dayKey]||0)+bindingPlan.changes.length;
          rows=rows.filter(row=>!bindingPlan.held.has(row.sourceId));
          entries=getRecoveryRegistryEntries(group.dayKey);
          dayRows=readRecoveryCanonicalDayRows(group.dayKey);
        }
        const otherLeagueKeys = new Set(dayRows.filter(row => row.leagueSlug !== group.slug)
          .flatMap(row => canonicalMergeIdentityKeys(row)));
        const compatible = rows.filter(row => coverageRegistryCompatible(row, entries) &&
          !canonicalMergeIdentityKeys(row).some(key => otherLeagueKeys.has(key)));
        attempt.quarantinedSupplementRows += rows.length - compatible.length;
        const filtered = filterCoverageSupplement(current.fixtures, compatible, {
          slug: group.slug, identityResolver: getProductionIdentityResolver()
        });
        rows = filtered.additions;
        attempt.quarantinedSupplementRows += filtered.quarantined;
      }
      if (!rows.length) continue;
      const merged = mergeCanonicalFixtures(current.fixtures, rows);
      const persisted = writeCanonicalLeague(group.dayKey, group.slug, merged, {
        acquisitionProvider: candidate.id,
        requestedLeagueSlug: slug,
        requestedDayKey: dayKey,
        mergedAt: new Date().toISOString()
      }, current);
      if (recovery) {
        // Register only candidates whose exact identity survived the canonical
        // write and membership gate. Existing canonical/provider bindings stay intact.
        const retained = rows.filter(row => persisted.fixtures.some(saved =>
          saved.canonicalId === row.canonicalId && saved.source === row.source &&
          saved.sourceId === row.sourceId && saved.leagueSlug === group.slug &&
          saved.dayKey === group.dayKey));
        attempt.quarantinedSupplementRows += rows.length - retained.length;
        rows = retained;
        for (const row of rows) {
          if (!coverageRegistryCompatible(row, getRecoveryRegistryEntries(group.dayKey))) {
            throw Error("coverage_registry_binding_changed_after_canonical_write");
          }
          registerMatch(group.dayKey, row, {strictRecovery:true});
        }
      }
      stats.accepted += rows.length;
      acceptedThisProvider += rows.length;
      if (group.dayKey === dayKey && group.slug === slug) attempt.acceptedTargetRows += rows.length;
      stats.writtenByDay[group.dayKey] = (stats.writtenByDay[group.dayKey] || 0) + rows.length;
    }
    if (acceptedThisProvider > 0) {
      if (!usableProvider) stats.provider = candidate.id;
      usableProvider = true;
    }
    const canonicalCount = recovery ? readCanonicalLeague(dayKey, slug).fixtures.length : 0;
    if (!recovery && acceptedThisProvider > 0) break;
    if (recovery && !shouldContinueCoverageRecovery({ targetCount, canonicalCount,
      acceptedTargetRows: attempt.acceptedTargetRows,
      missingFlashscoreIds: missingFlashscoreMembership(requiredFlashscoreIds, readRecoveryCanonicalDayRows(dayKey),{dayKey,slug}) })) break;
  }
  stats.provider ||= stats.providerAttempts[0]?.provider || plannedProviders[0].id;
  if (stats.providerAttempts.every(a => a.error)) {
    stats.error = stats.providerAttempts[0]?.error || "all_providers_failed";
    return stats;
  }
  if (recovery) {
    stats.coverageActual = readCanonicalLeague(dayKey, slug).fixtures.length;
    stats.coverageDeficit = Math.max(0, targetCount - stats.coverageActual);
    stats.missingFlashscoreIds = missingFlashscoreMembership(requiredFlashscoreIds, readRecoveryCanonicalDayRows(dayKey),{dayKey,slug});
    if (stats.coverageDeficit > 0 || stats.missingFlashscoreIds.length > 0) {
      stats.error = "coverage_shortfall_after_provider_attempts";
      return stats;
    }
  }

  stats.ok = true;
  return stats;
}


function espnDateFromDayKey(dayKey) {
  return String(dayKey || "").replaceAll("-", "");
}

function extractEspnLeagueId(uid) {
  const match = String(uid || "").match(/~l:(\d+)~/);
  return match ? match[1] : null;
}

async function fetchJson(url, label) {
  const res = await fetch(url, {
    headers: {
      "user-agent": "Mozilla/5.0 Ai-MatchLab fixture acquisition",
      "accept": "application/json,text/plain,*/*"
    }
  });

  if (!res.ok) {
    await res.body?.cancel?.();
    throw new Error(String(label || "fetch") + " http_" + String(res.status));
  }

  return res.json();
}

function flattenEspnDropdownLeagues(payload) {
  const rows = [];

  function walk(node) {
    if (!node || typeof node !== "object") return;

    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }

    const id = node.id != null ? String(node.id) : extractEspnLeagueId(node.uid);

    if (id && (node.slug || node.name || node.shortName || node.abbreviation)) {
      rows.push({
        id,
        slug: node.slug || null,
        name: node.name || null,
        shortName: node.shortName || null,
        abbreviation: node.abbreviation || null
      });
    }

    for (const key of Object.keys(node)) {
      const value = node[key];
      if (value && typeof value === "object") walk(value);
    }
  }

  walk(payload?.leagues || payload);

  const byId = new Map();
  for (const row of rows) {
    if (!byId.has(row.id)) byId.set(row.id, row);
  }

  return byId;
}

function existingCanonicalIdsForDay(dayKey) {
  const dir = resolveDataPath("canonical-fixtures", dayKey);
  const ids = new Set();

  if (!fs.existsSync(dir)) return ids;

  for (const file of fs.readdirSync(dir).filter(x => x.endsWith(".json"))) {
    const payload = readJson(path.join(dir, file), null);
    const rows = Array.isArray(payload?.fixtures) ? payload.fixtures : [];

    for (const row of rows) {
      const id = stableFixtureId(row);
      if (id) ids.add(id);
    }
  }

  return ids;
}

async function acquireEspnAllScoreboardSupplemental({
  dayKey,
  allowedDays,
  effectiveSeeds = LEAGUE_SEEDS,
  recordSkippedSlugs = true
}) {
  // Accept every DECLARED league here, in-season or not: an event actually
  // present in ESPN's all-scoreboard is a stronger fixture signal than the
  // season-calendar heuristic (which produced false negatives for leagues
  // like gab.1/mwi.1/zim.1). The declared-registry boundary still applies.
  const declaredSeedSet = new Set(
    (Array.isArray(effectiveSeeds) ? effectiveSeeds : [])
      .map(x => String(x || "").trim())
      .filter(Boolean)
      .filter(slug => !isDisabledLeague(slug))
  );
  const dateWindowArr = [...allowedDays];
  const inSeasonSeedSet = new Set(
    [...declaredSeedSet].filter(slug => inSeasonForWindow(slug, dateWindowArr))
  );
  const targetSeedSet = declaredSeedSet;

  const stats = {
    provider: "espn_all_scoreboard",
    dayKey,
    ok: false,
    rawEvents: 0,
    normalized: 0,
    accepted: 0,
    existingCanonicalUpdates: 0,
    skippedOtherDay: 0,
    skippedOutOfTargetSeeds: 0,
    skippedNoLeagueSlug: 0,
    writtenByDay: {},
    byLeague: {},
    error: null
  };

  try {
    const supplementalDays = [
      shiftDay(dayKey, -1),
      dayKey
    ].filter(Boolean);

    const scoreboardUrls = [...new Set(supplementalDays.map(d =>
      ESPN_BASE + "/all/scoreboard?dates=" + espnDateFromDayKey(d) + "&limit=1000"
    ))];

    const dropdownUrl = "https://site.api.espn.com/apis/site/v2/leagues/dropdown?lang=en&region=us&calendartype=whitelist&limit=1000&sport=soccer";

    const [scoreboards, dropdown] = await Promise.all([
      Promise.all(scoreboardUrls.map((url, idx) => fetchJson(url, "espn_all_scoreboard_" + supplementalDays[idx]))),
      fetchJson(dropdownUrl, "espn_dropdown")
    ]);

    const dropdownById = flattenEspnDropdownLeagues(dropdown);
    const eventById = new Map();

    for (const scoreboard of scoreboards) {
      const rows = Array.isArray(scoreboard?.events) ? scoreboard.events : [];
      for (const event of rows) {
        const id = String(event?.id || "").trim();
        if (!id) continue;
        eventById.set(id, event);
      }
    }

    const events = [...eventById.values()];
    stats.supplementalDays = supplementalDays;
    stats.scoreboardUrls = scoreboardUrls;
    const existingIds = existingCanonicalIdsForDay(dayKey);
    const grouped = new Map();

    stats.rawEvents = events.length;

    for (const event of events) {
      const eventId = String(event?.id || "").trim();
      if (!eventId) continue;

      const existedInCanonical = existingIds.has(eventId);

      const leagueId = extractEspnLeagueId(event?.uid);
      const dropdownLeague = leagueId ? dropdownById.get(leagueId) : null;
      const rawSlug = String(dropdownLeague?.slug || "").trim();
      const slug = canonicalEspnLeagueSlug(rawSlug);

      if (!slug) {
        stats.skippedNoLeagueSlug++;
        continue;
      }

      if (slug !== rawSlug) {
        if (!stats.aliasedSlugSample) stats.aliasedSlugSample = {};
        const aliasKey = rawSlug + "->" + slug;
        stats.aliasedSlugSample[aliasKey] = (stats.aliasedSlugSample[aliasKey] || 0) + 1;
      }

      if (!targetSeedSet.has(slug)) {
        if (recordSkippedSlugs) {
          stats.skippedOutOfTargetSeeds++;

          if (!stats.skippedSlugSample) {
            stats.skippedSlugSample = {};
          }

          stats.skippedSlugSample[slug] =
            (stats.skippedSlugSample[slug] || 0) +
            1;
        }

        continue;
      }

      const normalized = normalizeFixture(event, slug);
      if (!normalized) continue;

      stats.normalized++;

      const fixtureDay = String(normalized.dayKey || "").trim();

      if (!allowedDays.has(fixtureDay) || fixtureDay !== dayKey) {
        stats.skippedOtherDay++;
        continue;
      }

      const row = serializeFixture(
        {
          ...normalized,
          providerLeagueSlug: rawSlug || slug,
          leagueSlug: slug,
          leagueName: leagueName(slug)
        },
        "espn_all_scoreboard",
        dayKey
      );

      const key = fixtureDay + "::" + slug;

      if (!grouped.has(key)) {
        grouped.set(key, {
          dayKey: fixtureDay,
          slug,
          rows: []
        });
      }

      grouped.get(key).rows.push(row);
      existingIds.add(eventId);
      stats.accepted++;
      if (existedInCanonical) {
        stats.existingCanonicalUpdates++;
      }
      if (!inSeasonSeedSet.has(slug)) {
        if (!stats.seasonOverrideAccepted) stats.seasonOverrideAccepted = {};
        stats.seasonOverrideAccepted[slug] = (stats.seasonOverrideAccepted[slug] || 0) + 1;
      }
      stats.byLeague[slug] = (stats.byLeague[slug] || 0) + 1;
    }

    for (const group of grouped.values()) {
      const current = readCanonicalLeague(group.dayKey, group.slug);
      const merged = mergeCanonicalFixtures(current.fixtures, group.rows);

      writeCanonicalLeague(group.dayKey, group.slug, merged, {
        acquisitionProvider: "espn_all_scoreboard",
        requestedLeagueSlug: "all",
        requestedDayKey: dayKey,
        mergedAt: new Date().toISOString(),
        mode: "supplemental_target_seed_only"
      }, current);

      stats.writtenByDay[group.dayKey] =
        (stats.writtenByDay[group.dayKey] || 0) + group.rows.length;
    }

    stats.ok = true;
    return stats;
  } catch (err) {
    stats.error = String(err?.message || err);
    return stats;
  }
}
function readCanonicalCoverage(dayKey) {
  const dir = resolveDataPath("canonical-fixtures", dayKey);

  const out = {
    dayKey,
    leagues: 0,
    fixtures: 0,
    byLeague: []
  };

  if (!fs.existsSync(dir)) {
    return out;
  }

  const files = fs.readdirSync(dir).filter(x => x.endsWith(".json"));

  for (const file of files) {
    const payload = readJson(path.join(dir, file), null);
    if (!payload) continue;

    const count = Array.isArray(payload.fixtures)
      ? payload.fixtures.length
      : Number(payload.count || 0);

    out.leagues++;
    out.fixtures += count;

    out.byLeague.push({
      slug: payload.leagueSlug || file.replace(/\.json$/, ""),
      leagueName: payload.leagueName || leagueName(file.replace(/\.json$/, "")),
      count
    });
  }

  out.byLeague.sort((a, b) => b.count - a.count || a.slug.localeCompare(b.slug));
  return out;
}

function writeCoverageReport(dayKey, report) {
  writeJson(
    resolveDataPath(
      "coverage-reports",
      `${dayKey}.json`
    ),
    report
  );
}

function mergeCountMaps(
  base,
  additional
) {
  const out = {
    ...(base || {})
  };

  for (const [key, value] of Object.entries(additional || {})) {
    out[key] =
      Number(out[key] || 0) +
      Number(value || 0);
  }

  return out;
}

export function mergeSameDayAdmissionSupplemental(
  initial,
  retry,
  newlyAdmittedSlugs = []
) {
  const admittedSet =
    new Set(
      (Array.isArray(newlyAdmittedSlugs)
        ? newlyAdmittedSlugs
        : []
      )
        .map(value => String(value || "").trim())
        .filter(Boolean)
    );

  const skippedSlugSample = {
    ...(initial?.skippedSlugSample || {})
  };

  let removedSkippedCount = 0;

  for (const slug of admittedSet) {
    removedSkippedCount +=
      Number(skippedSlugSample[slug] || 0);

    delete skippedSlugSample[slug];
  }

  return {
    ...(initial || {}),
    accepted:
      Number(initial?.accepted || 0) +
      Number(retry?.accepted || 0),
    normalized:
      Number(initial?.normalized || 0) +
      Number(retry?.normalized || 0),
    existingCanonicalUpdates:
      Number(initial?.existingCanonicalUpdates || 0) +
      Number(retry?.existingCanonicalUpdates || 0),
    skippedOutOfTargetSeeds:
      Math.max(
        0,
        Number(initial?.skippedOutOfTargetSeeds || 0) -
        removedSkippedCount
      ),
    writtenByDay:
      mergeCountMaps(
        initial?.writtenByDay,
        retry?.writtenByDay
      ),
    byLeague:
      mergeCountMaps(
        initial?.byLeague,
        retry?.byLeague
      ),
    skippedSlugSample:
      Object.keys(skippedSlugSample).length > 0
        ? skippedSlugSample
        : undefined,
    error:
      initial?.error ||
      retry?.error ||
      null,
    sameDayAdmissionRetry: {
      attempted:
        admittedSet.size > 0,
      newlyAdmittedSlugs:
        [...admittedSet],
      ok:
        retry?.ok !== false,
      accepted:
        Number(retry?.accepted || 0),
      normalized:
        Number(retry?.normalized || 0),
      existingCanonicalUpdates:
        Number(retry?.existingCanonicalUpdates || 0),
      error:
        retry?.error || null
    }
  };
}

export async function runFixtureAcquisitionChunk
(options = {}) {
  const opts = {
    ...parseArgs([]),
    ...options
  };

  const state = readState();

  if (opts.reset) {
    state.cursor = 0;
  }

  const dateWindow = buildDateWindow(
    opts.dayKey,
    opts.daysBack,
    opts.daysForward
  );

  const journal=createRecoveryBindingJournal();
  for(const day of dateWindow)if(journal.pending(day))journal.recover(day);
  const allowedDays =
    new Set(dateWindow);

  const leagueAdmission =
    effectiveLeagueSeedsForDay(
      opts.dayKey,
      {
        write:
          opts.writeLeagueAdmission !==
          false
      }
    );

  const effectiveSeeds =
    leagueAdmission.effectiveSeeds;

  // Explicit recovery mode: force-acquire exactly these leagues, ignoring the
  // season filter and cursor. Used by the self-heal recovery pass to re-fetch
  // leagues that ended a day BROKEN (expected matches but zero canonical).
  const explicitLeagues = Array.isArray(opts.explicitLeagues)
    ? opts.explicitLeagues.map(x => String(x || "").trim()).filter(Boolean).filter(slug => !isDisabledLeague(slug))
    : null;

  const chunk = explicitLeagues && explicitLeagues.length
    ? {
        seeds: explicitLeagues,
        allSeeds: explicitLeagues,
        seasonOverrides: explicitLeagues,
        selectionDiagnostics: {
          explicitMode: true,
          explicitLeagues,
          disabledExplicitLeaguesSuppressed: Array.isArray(opts.explicitLeagues)
            ? opts.explicitLeagues
                .map(x => String(x || "").trim())
                .filter(Boolean)
                .filter(slug => isDisabledLeague(slug))
            : []
        },
        selected: explicitLeagues,
        startCursor: 0,
        nextCursor: state.cursor
      }
    : opts.fullPass
      ? selectLeagueChunk({
          cursor: 0,
          chunkSize:
            Number.MAX_SAFE_INTEGER,
          dateWindow,
          effectiveSeeds
        })
      : selectLeagueChunk({
          cursor: state.cursor,
          chunkSize: opts.chunkSize,
          dateWindow,
          effectiveSeeds
        });

  if (opts.fullPass) {
    chunk.startCursor = 0;
    chunk.nextCursor = state.cursor;
  }

  const startedAt = new Date().toISOString();

  const report = {
    ok: true,
    type: opts.fullPass ? "fixture_acquisition_full_pass" : "fixture_acquisition_chunk",
    fullPass: Boolean(opts.fullPass),
    startedAt,
    finishedAt: null,
    baseDayKey: opts.dayKey,
    daysBack: opts.daysBack,
    daysForward: opts.daysForward,
    dateWindow,
    totalSeedCount: chunk.allSeeds ? chunk.allSeeds.length : chunk.seeds.length,
    leagueSeedCount: chunk.seeds.length,
    seasonOverrides: chunk.seasonOverrides || [],
    selectionDiagnostics: {
      ...(chunk.selectionDiagnostics || {}),
      leagueAdmission: {
        schema:
          leagueAdmission.artifact
            ?.schema || null,
        admittedSlugs:
          leagueAdmission.admittedSeeds,
        admittedCount:
          leagueAdmission
            .admittedSeeds.length,
        staticSeedCount:
          leagueAdmission
            .staticSeeds.length,
        effectiveSeedCount:
          leagueAdmission
            .effectiveSeeds.length,
        artifactSummary:
          leagueAdmission.artifact
            ?.summary || null
      }
    },
    chunkSize: opts.fullPass ? chunk.selected.length : opts.chunkSize,
    startCursor: chunk.startCursor,
    nextCursor: chunk.nextCursor,
    selectedLeagues: chunk.selected,
    results: [],
    summary: {
      leagueDaysAttempted: 0,
      rawEvents: 0,
      normalized: 0,
      accepted: 0,
      failedFetches: 0,
      noAdapter: 0
    },
    coverage: null
  };

  for (const slug of chunk.selected) {
    for (const fetchDay of dateWindow) {
      const row = await acquireLeagueDay({
        slug,
        dayKey: fetchDay,
        allowedDays,
        targetCount: explicitLeagues?.includes(slug) && fetchDay === opts.dayKey
          ? opts.coverageTargets?.[slug] : null,
        requiredFlashscoreIds: explicitLeagues?.includes(slug) && fetchDay === opts.dayKey
          ? opts.coverageRequiredFlashscoreIds?.[slug] || [] : []
      });

      report.results.push(row);
      report.summary.leagueDaysAttempted++;
      report.summary.rawEvents += Number(row.rawEvents || 0);
      report.summary.normalized += Number(row.normalized || 0);
      report.summary.accepted += Number(row.accepted || 0);

      if (row.error === "no_enabled_adapter_for_league") {
        report.summary.noAdapter++;
      } else if (row.error) {
        report.summary.failedFetches++;
      }
    }
  }

  // Explicit recovery is a targeted re-fetch of specific leagues; skip the
  // full all-scoreboard scan and never overwrite the day's main coverage
  // report or advance the round-robin cursor.
  const isExplicit = Boolean(explicitLeagues && explicitLeagues.length);
  const shouldRefreshDownstreamAfterCanonicalChange = opts.refreshDownstreamAfterCanonicalChange === null
    ? isExplicit
    : opts.refreshDownstreamAfterCanonicalChange === true;

  const supplemental = isExplicit
    ? { provider: "skipped_explicit_mode", ok: true, rawEvents: 0, normalized: 0, accepted: 0, writtenByDay: {}, error: null, existingCanonicalUpdates: 0, skippedOtherDay: 0, skippedOutOfTargetSeeds: 0, skippedNoLeagueSlug: 0, byLeague: {} }
    : await acquireEspnAllScoreboardSupplemental({
        dayKey: opts.dayKey,
        allowedDays,
        effectiveSeeds
      });

  report.results.push({
    slug: "all",
    leagueName: "ESPN All Scoreboard Supplemental",
    dayKey: opts.dayKey,
    providerMode: "supplemental",
    providerExecution: "target_seed_only",
    provider: supplemental.provider,
    ok: supplemental.ok,
    rawEvents: supplemental.rawEvents,
    normalized: supplemental.normalized,
    accepted: supplemental.accepted,
    writtenByDay: supplemental.writtenByDay,
    error: supplemental.error,
    existingCanonicalUpdates: supplemental.existingCanonicalUpdates,
    skippedOtherDay: supplemental.skippedOtherDay,
    skippedOutOfTargetSeeds: supplemental.skippedOutOfTargetSeeds,
    skippedNoLeagueSlug: supplemental.skippedNoLeagueSlug,
    skippedSlugSample: supplemental.skippedSlugSample,
    aliasedSlugSample: supplemental.aliasedSlugSample,
    byLeague: supplemental.byLeague
  });

  report.summary.rawEvents += Number(supplemental.rawEvents || 0);
  report.summary.normalized += Number(supplemental.normalized || 0);
  report.summary.accepted += Number(supplemental.accepted || 0);

  if (supplemental.error) {
    report.summary.failedFetches++;
  }

  let finalSupplemental = {
    ...supplemental
  };

  report.summary.supplementalAllScoreboard = {
    provider: finalSupplemental.provider,
    ok: finalSupplemental.ok,
    rawEvents: finalSupplemental.rawEvents,
    normalized: finalSupplemental.normalized,
    accepted: finalSupplemental.accepted,
    existingCanonicalUpdates:
      finalSupplemental.existingCanonicalUpdates,
    skippedOtherDay:
      finalSupplemental.skippedOtherDay,
    skippedOutOfTargetSeeds:
      finalSupplemental.skippedOutOfTargetSeeds,
    skippedNoLeagueSlug:
      finalSupplemental.skippedNoLeagueSlug,
    skippedSlugSample:
      finalSupplemental.skippedSlugSample,
    aliasedSlugSample:
      finalSupplemental.aliasedSlugSample,
    byLeague:
      finalSupplemental.byLeague,
    error:
      finalSupplemental.error
  };

  report.coverage =
    readCanonicalCoverage(opts.dayKey);

  report.finishedAt =
    new Date().toISOString();

  report.type =
    isExplicit
      ? "fixture_acquisition_recovery"
      : report.type;

  // Recovery runs must not clobber the day's main coverage report.
  if (!isExplicit) {
    // Persist first-pass evidence so today's observation can satisfy the
    // multi-day admission threshold during this same acquisition run.
    writeCoverageReport(
      opts.dayKey,
      report
    );

    const refreshedArtifact =
      buildAndWriteDailyLeagueAdmission(
        opts.dayKey,
        {
          write:
            opts.writeLeagueAdmission !==
            false
        }
      );

    const previouslyAdmitted =
      new Set(
        leagueAdmission.admittedSeeds
      );

    const newlyAdmittedSlugs =
      (refreshedArtifact?.admittedSlugs || [])
        .filter(slug =>
          !previouslyAdmitted.has(slug)
        );

    if (newlyAdmittedSlugs.length > 0) {
      const retrySupplemental =
        await acquireEspnAllScoreboardSupplemental({
          dayKey: opts.dayKey,
          allowedDays,
          effectiveSeeds:
            newlyAdmittedSlugs,
          recordSkippedSlugs:
            false
        });

      finalSupplemental =
        mergeSameDayAdmissionSupplemental(
          supplemental,
          retrySupplemental,
          newlyAdmittedSlugs
        );

      report.summary.accepted +=
        Number(retrySupplemental.accepted || 0);

      report.summary.normalized +=
        Number(retrySupplemental.normalized || 0);

      if (retrySupplemental.error) {
        report.summary.failedFetches++;
      }

      report.results.push({
        slug: "all_same_day_admission_retry",
        leagueName:
          "ESPN All Scoreboard Same-Day Admission Retry",
        dayKey:
          opts.dayKey,
        providerMode:
          "supplemental_admission_retry",
        providerExecution:
          "newly_admitted_only",
        provider:
          retrySupplemental.provider,
        ok:
          retrySupplemental.ok,
        rawEvents:
          retrySupplemental.rawEvents,
        normalized:
          retrySupplemental.normalized,
        accepted:
          retrySupplemental.accepted,
        writtenByDay:
          retrySupplemental.writtenByDay,
        error:
          retrySupplemental.error,
        existingCanonicalUpdates:
          retrySupplemental.existingCanonicalUpdates,
        byLeague:
          retrySupplemental.byLeague,
        newlyAdmittedSlugs
      });

      report.coverage =
        readCanonicalCoverage(opts.dayKey);
    }

    report.selectionDiagnostics.leagueAdmission = {
      schema:
        refreshedArtifact?.schema || null,
      admittedSlugs:
        refreshedArtifact?.admittedSlugs || [],
      admittedCount:
        refreshedArtifact?.summary?.admittedCount || 0,
      pendingCount:
        refreshedArtifact?.summary?.pendingCount || 0,
      rejectedCount:
        refreshedArtifact?.summary?.rejectedCount || 0,
      staticSeedCount:
        leagueAdmission.staticSeeds.length,
      effectiveSeedCount:
        effectiveLeagueSeedsForDay(
          opts.dayKey,
          {
            artifact:
              refreshedArtifact
          }
        ).effectiveSeeds.length,
      artifactSummary:
        refreshedArtifact?.summary || null,
      newlyAdmittedSlugs
    };

    report.summary.supplementalAllScoreboard = {
      provider:
        finalSupplemental.provider,
      ok:
        finalSupplemental.ok,
      rawEvents:
        finalSupplemental.rawEvents,
      normalized:
        finalSupplemental.normalized,
      accepted:
        finalSupplemental.accepted,
      existingCanonicalUpdates:
        finalSupplemental.existingCanonicalUpdates,
      skippedOtherDay:
        finalSupplemental.skippedOtherDay,
      skippedOutOfTargetSeeds:
        finalSupplemental.skippedOutOfTargetSeeds,
      skippedNoLeagueSlug:
        finalSupplemental.skippedNoLeagueSlug,
      skippedSlugSample:
        finalSupplemental.skippedSlugSample,
      aliasedSlugSample:
        finalSupplemental.aliasedSlugSample,
      byLeague:
        finalSupplemental.byLeague,
      sameDayAdmissionRetry:
        finalSupplemental.sameDayAdmissionRetry || {
          attempted: false,
          newlyAdmittedSlugs: []
        },
      error:
        finalSupplemental.error
    };

    report.finishedAt =
      new Date().toISOString();

    writeCoverageReport(
      opts.dayKey,
      report
    );

    // Keep refreshedArtifact as the authoritative admission decision.
    // Rebuilding from the finalized report would remove today's evidence
    // after an admitted slug is cleared from skippedSlugSample and could
    // incorrectly regress a same-day admission back to pending.
  }

  if (!opts.fullPass && !isExplicit) {
    state.cursor = chunk.nextCursor;
    state.updatedAt = report.finishedAt;
    state.lastRun = {
      baseDayKey: opts.dayKey,
      chunkSize: opts.chunkSize,
      daysBack: opts.daysBack,
      daysForward: opts.daysForward,
      startCursor: chunk.startCursor,
      nextCursor: chunk.nextCursor,
      selectedLeagues: chunk.selected,
      summary: report.summary,
      coverage: report.coverage
    };

    writeState(state);
  } else {
    report.stateUpdateSkipped = true;
  }

  if (
    shouldRefreshDownstreamAfterCanonicalChange &&
    Number(report?.summary?.accepted || 0) > 0
  ) {
    try {
      report.downstreamRefresh = await refreshValueArtifactsDay(opts.dayKey, {
        updateLatest: opts.updateLatest
      });
    } catch (err) {
      report.downstreamRefresh = {
        ok: false,
        reason: "downstream_refresh_failed_after_canonical_change",
        error: err?.message || String(err)
      };
      report.ok = false;
    }
  } else {
    report.downstreamRefresh = {
      ok: true,
      skipped: true,
      reason: shouldRefreshDownstreamAfterCanonicalChange
        ? "no_canonical_rows_accepted"
        : "refresh_downstream_disabled"
    };
  }

  // Persist explicit recovery evidence only after state/update and
  // downstream-refresh diagnostics have been finalized.
  if (isExplicit) {
    const recoveryFile = resolveDataPath(
      "coverage-reports",
      `${opts.dayKey}.recovery.json`
    );
    writeJson(recoveryFile, report);
  }

  return report;
}

const isCli = (() => {
  try {
    return path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1] || "");
  } catch {
    return false;
  }
})();

if (isCli) {
  const args = parseArgs();

  runFixtureAcquisitionChunk(args)
    .then(report => {
      console.log(JSON.stringify({
        ok: report.ok,
        type: report.type,
        fullPass: report.fullPass,
        baseDayKey: report.baseDayKey,
        selectedLeagues: report.selectedLeagues,
        selectionDiagnostics: report.selectionDiagnostics,
        startCursor: report.startCursor,
        nextCursor: report.nextCursor,
        summary: report.summary,
        coverage: report.coverage,
        downstreamRefresh: report.downstreamRefresh || null,
        reportFile: resolveDataPath("coverage-reports", `${report.baseDayKey}.json`)
      }, null, 2));
    })
    .catch(err => {
      console.error("[fixture-acquisition] failed", err);
      process.exitCode = 1;
    });
}

