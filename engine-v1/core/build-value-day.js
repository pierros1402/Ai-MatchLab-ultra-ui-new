import fs from "fs";
import path from "node:path";
import { checkpointHistoryIfRequired, writeHistoryJsonAtomic } from "../storage/history-preservation.js";
import { createValueDecisionEvidence } from "../storage/value-decision-evidence.js";
import { ensureDir, resolveDataPath } from "../storage/data-root.js";
import {
  evaluateMatchValue,
  loadValueIndexes,
  loadModelPriors
} from "./value-engine-v1.js";
import { buildMatchIntelligence, createMatchIntelligenceContext } from "./build-match-intelligence.js";
import { currentSeason } from "./season.js";
import { canonicalFixturesForDay } from "./day-fixture-universe.js";
import {
  buildValueFixtureUniverse,
  valueFixtureUniverseContract
} from "./value-fixture-universe.js";
import { adjustPlanAValue } from "./opponent-strength-adjusted-form.js";
import { captureAutonomousBoundary } from "./autonomous-value-boundary-evidence.js";
import { loadOpponentAdjustedProfiles } from "./opponent-strength-profile-loader.js";
import { createValueModifierContext } from "./value-context-modifiers.js";

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function readDetailsSnapshot(dayKey, ...ids) {
  // Details are keyed by canonicalId; a fixture's matchId can be a raw provider
  // id (numeric ESPN) that does NOT match the detail filename. Try every id the
  // caller knows (canonicalId first) so ESPN-observed matches still resolve
  // their detail instead of silently building value with no context.
  const candidates = [...new Set(ids.map(id => String(id || "").trim()).filter(Boolean))];

  for (const id of candidates) {
    const canonical = readJsonSafe(resolveDataPath("details", dayKey, `${id}.json`), null);
    if (canonical) return canonical;
  }

  for (const id of candidates) {
    const snapshot = readJsonSafe(resolveDataPath("deploy-snapshots", dayKey, "details", `${id}.json`), null);
    if (snapshot) return snapshot;
  }

  return null;
}

const STRICT_VALUE_POLICY_VERSION = "statistical-value-policy-v2.3";

function valueNum(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function valueAvg(values, fallback = 0) {
  const nums = values.map(v => Number(v)).filter(Number.isFinite);
  if (!nums.length) return fallback;
  return nums.reduce((sum, n) => sum + n, 0) / nums.length;
}


function round(value, digits = 3) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const factor = 10 ** digits;
  return Math.round(n * factor) / factor;
}
function renormalize1X2Scores(scores = {}) {
  const home = Number(scores.homeWinScore) || 0;
  const draw = Number(scores.drawScore) || 0;
  const away = Number(scores.awayWinScore) || 0;
  const sum = home + draw + away;

  if (sum <= 0) {
    return {
      homeWinScore: 0.33,
      drawScore: 0.34,
      awayWinScore: 0.33
    };
  }

  return {
    homeWinScore: home / sum,
    drawScore: draw / sum,
    awayWinScore: away / sum
  };
}

function getValueRecencyEntries(value) {
  const recency = value?.meta?.recency || {};
  return [
    recency.homeOverall,
    recency.awayOverall,
    recency.homeSide,
    recency.awaySide
  ].filter(Boolean);
}

export function computeStatisticalReadiness(value, confidence) {
  const entries = getValueRecencyEntries(value);
  const sampleScore = valueAvg(
    // Readiness represents real current-season form evidence. `sample` may
    // include up to three prior observations after model blending, so only
    // `rawSample` is allowed to contribute to this readiness component.
    // Priors remain available to the statistical model after the hard
    // current-form admission gate has passed.
    entries.map(e => Math.min(1, valueNum(e?.rawSample, 0) / 5)),
    0.55
  );
  const freshnessScore = valueAvg(entries.map(e => e?.freshnessScore), 0.55);
  const continuityScore = valueAvg(entries.map(e => e?.continuityScore), 0.55);
  const formWeightScore = valueAvg(entries.map(e => e?.formContinuityWeight), 0.55);
  const matchupScore = Math.min(1, valueNum(value?.meta?.matchupSample, 0) / 5);
  const matchProfileScore = Math.min(1, Math.max(0.45, valueNum(value?.meta?.matchProfileConfidence, 0)));

  return clamp01(
    (sampleScore * 0.24) +
      (freshnessScore * 0.12) +
      (continuityScore * 0.14) +
      (formWeightScore * 0.18) +
      (Math.min(1, valueNum(confidence, 0)) * 0.20) +
      (matchupScore * 0.06) +
      (matchProfileScore * 0.06)
  );
}

function computeFormContinuityHaircut(value) {
  const entries = getValueRecencyEntries(value);
  const formWeightScore = valueAvg(entries.map(e => e?.formContinuityWeight), 0.65);
  const maxGap = Math.max(
    ...entries.map(e => Math.max(valueNum(e?.daysSinceLastMatch, 0), valueNum(e?.maxInternalGap, 0))),
    0
  );

  let gapHaircut = 0;
  if (maxGap > 35) gapHaircut = 0.12;
  else if (maxGap > 21) gapHaircut = 0.08;
  else if (maxGap > 14) gapHaircut = 0.045;

  const weightHaircut = Math.max(0, 1 - formWeightScore) * 0.12;
  return Math.max(gapHaircut, weightHaircut);
}

function adjustedValueConfidence(value, confidence) {
  return clamp01(valueNum(confidence, 0) - computeFormContinuityHaircut(value));
}

function strictBand({ score, confidence, readiness, high, medium }) {
  if (
    score >= high.score &&
    confidence >= high.confidence &&
    readiness >= high.readiness
  ) {
    return "HIGH";
  }

  if (
    medium &&
    score >= medium.score &&
    confidence >= medium.confidence &&
    readiness >= medium.readiness
  ) {
    return "MEDIUM";
  }

  return "LOW";
}

function normalizeOutcomeScores(value) {
  return renormalize1X2Scores({
    homeWinScore: value?.homeWinScore,
    drawScore: value?.drawScore,
    awayWinScore: value?.awayWinScore
  });
}

// ------------------------------
// LOCAL CACHES
// ------------------------------
const __seasonResourceCache = new Map();
const __valueDayCache = new Map();

// ------------------------------
export function isPreMatchFixtureStatus(match) {
  const tokens = [
    match?.status,
    match?.statusType,
    match?.rawStatus,
    match?.operationalState
  ]
    .map(value =>
      String(value || "")
        .trim()
        .toUpperCase()
    )
    .filter(Boolean);

  const terminalOrLiveTokens = [
    "LIVE",
    "IN_PROGRESS",
    "FIRST_HALF",
    "SECOND_HALF",
    "HALF_TIME",
    "HALFTIME",
    "FULL_TIME",
    "STATUS_FINAL",
    "FINAL",
    "FT",
    "POSTPONED",
    "CANCELLED",
    "CANCELED",
    "ABANDONED",
    "SUSPENDED"
  ];

  if (
    tokens.some(token =>
      terminalOrLiveTokens.some(blocked =>
        token === blocked ||
        token.includes(blocked)
      )
    )
  ) {
    return false;
  }

  return tokens.some(token =>
    token === "PRE" ||
    token === "SCHEDULED" ||
    token === "STATUS_SCHEDULED" ||
    token === "NOT_STARTED" ||
    token === "STATUS_NOT_STARTED"
  );
}

function isPlayable(match) {
  if (!match) return false;
  if (!match.homeTeam || !match.awayTeam) return false;
  if (!match.kickoffUtc) return false;

  const s = String(match.status || "").toUpperCase();

  if (s.includes("POSTPONED")) return false;
  if (s.includes("CANCELLED")) return false;

  return true;
}

// ------------------------------
function buildValueSnapshotPayload(date, result) {
  const payload = {
    date,
    source: result.source || null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    count: result.picks.length,
    picks: result.picks
  };

  return payload;
}

function writeValueSnapshot(date, result, outputPath = null) {
  ensureDir(outputPath ? path.dirname(path.resolve(outputPath)) : resolveDataPath("value"));
  const file = outputPath || resolveDataPath("value", `${date}.json`);
  writeHistoryJsonAtomic(file, buildValueSnapshotPayload(date, result));
}

// Production value-audit (rejection ledger). Report 2026-07-07 #5: production
// value shipped WITHOUT an audit — only Plan B had one — so a 0-pick day was
// indistinguishable from a broken pipeline. This is OBSERVABILITY ONLY: it
// records the decisions buildValueDay already makes at its existing stage
// predicates without mutating or re-scoring a pick (value scoring is frozen —
// value-baseline-2026-07-06). Audit write failures now fail the build: successful
// zero-pick observations must retain their evidence. Written to data/value/_audit/<day>.json;
// the deploy exporter ships it as value-audit.json.
function writeValueAudit(date, audit, auditPath = null) {
  ensureDir(auditPath ? path.dirname(path.resolve(auditPath)) : resolveDataPath("value", "_audit"));
  const file = auditPath || resolveDataPath("value", "_audit", `${date}.json`);
  writeHistoryJsonAtomic(file, audit);
}
// ------------------------------
async function getSeasonResources(season, force = false) {
  if (!force && __seasonResourceCache.has(season)) {
    return __seasonResourceCache.get(season);
  }

  const [indexes, priors] = await Promise.all([
    loadValueIndexes(season),
    loadModelPriors(season)
  ]);

  const resources = { indexes, priors };
  __seasonResourceCache.set(season, resources);
  return resources;
}

// ------------------------------
export function expandValueMarkets(match, value) {
  const items = [];

  const over15 = Number(value?.over15Score ?? -1);
  const over25 = Number(value?.over25Score ?? -1);
  const over35 = Number(value?.over35Score ?? -1);
  const btts = Number(value?.bttsScore ?? -1);
  const confidence = Number(value?.confidence ?? 0);
  const expectedTotalGoals = Number(value?.meta?.expectedTotalGoals ?? 0);

  const signals = Array.isArray(value?.signals) ? value.signals : [];
  const context = value?.context || null;

  const hasSignal = (name) => signals.includes(name);
  const hasAnySignal = (names) => names.some(name => hasSignal(name));

  const hasPoorForm = hasAnySignal([
    "ai_form_home_negative",
    "ai_form_home_poor",
    "ai_form_away_negative",
    "ai_form_away_poor"
  ]);

  const hasGoalSupport = hasAnySignal([
    "over25_support",
    "mutual_attack_profile",
    "matchup_goals_history",
    "ai_h2h_overlean"
  ]);

  const hasStrongGoalSupport = hasAnySignal([
    "mutual_attack_profile",
    "matchup_goals_history",
    "ai_h2h_overlean"
  ]);

  const hasBttsSupport = hasAnySignal([
    "btts_support",
    "mutual_attack_profile"
  ]);

  const hasGoalsBlocker = hasAnySignal([
    "defensive_profile",
    "under25_lean"
  ]);

  const hasBttsBlocker = hasAnySignal([
    "defensive_profile",
    "btts_no_lean",
    "under25_lean"
  ]);

  const aiStrongPositive = hasAnySignal([
    "ai_form_home_strong",
    "ai_form_away_strong"
  ]);

  const aiOverLean = hasSignal("ai_h2h_overlean");

  let adjustedOver15 = over15;
  let adjustedOver25 = over25;
  let adjustedOver35 = over35;
  let adjustedBtts = btts;

  const normalizedOutcomeScores = normalizeOutcomeScores(value);
  const adjusted1X2 = {
    home: Number(normalizedOutcomeScores.homeWinScore ?? -1),
    draw: Number(normalizedOutcomeScores.drawScore ?? -1),
    away: Number(normalizedOutcomeScores.awayWinScore ?? -1)
  };

  const readiness = computeStatisticalReadiness(value, confidence);
  const effectiveConfidence = adjustedValueConfidence(value, confidence);

  if (aiStrongPositive && !hasPoorForm) {
    adjustedOver25 *= 1.03;
    adjustedBtts *= 1.02;
    adjusted1X2.home *= 1.02;
    adjusted1X2.away *= 1.02;
  }

  if (aiOverLean && !hasGoalsBlocker) {
    adjustedOver25 *= 1.04;
    adjustedOver35 *= 1.03;
  }

  function buildValuePickMeta() {
    const homeWinScore = Number(value?.homeWinScore);
    const drawScore = Number(value?.drawScore);
    const awayWinScore = Number(value?.awayWinScore);

    const hasOutcomeScores =
      Number.isFinite(homeWinScore) &&
      Number.isFinite(drawScore) &&
      Number.isFinite(awayWinScore);

    const bestSide =
      Number.isFinite(homeWinScore) &&
      Number.isFinite(awayWinScore)
        ? (homeWinScore >= awayWinScore ? "HOME" : "AWAY")
        : null;

    const sideGap =
      Number.isFinite(homeWinScore) &&
      Number.isFinite(awayWinScore)
        ? Math.abs(homeWinScore - awayWinScore)
        : null;

    return {
      ...(value.meta || {}),
      ...(value.opponentAdjustedForm
        ? { opponentAdjustedForm: value.opponentAdjustedForm }
        : {}),
      valuePolicy: {
        version: STRICT_VALUE_POLICY_VERSION,
        oddsIndependent: true,
        type: "statistical_value",
        formGapHandling: "reduced_weight_not_rejected"
      },
      readiness: round(readiness, 3),
      adjustedConfidence: round(effectiveConfidence, 3),
      outcomeScores: hasOutcomeScores
        ? {
            homeWinScore,
            drawScore,
            awayWinScore,
            bestSide,
            sideGap,
            drawGapToBestSide:
              bestSide === "HOME"
                ? homeWinScore - drawScore
                : awayWinScore - drawScore
          }
        : null
    };
  }

  function pushPick({ market, marketName, pick, score, band, policyReason }) {
    if (!band || band === "LOW") return;

    items.push({
      matchId: match.matchId,
      leagueSlug: match.leagueSlug,
      homeTeam: match.homeTeam,
      awayTeam: match.awayTeam,
      kickoff: match.kickoffUtc,
      market,
      marketName,
      pick,
      score: round(score, 3),
      band,
      confidence: round(effectiveConfidence, 3),
      rawConfidence: round(confidence, 3),
      readiness: round(readiness, 3),
      signals: [...signals],
      meta: {
        ...buildValuePickMeta(),
        policyReason
      },
      context
    });
  }

  // 1X2: strict home/away only; draw is deliberately rare and HIGH-only.
  if (
    Number.isFinite(adjusted1X2.home) &&
    Number.isFinite(adjusted1X2.draw) &&
    Number.isFinite(adjusted1X2.away)
  ) {
    const outcomes = [
      { pick: "HOME", score: adjusted1X2.home },
      { pick: "DRAW", score: adjusted1X2.draw },
      { pick: "AWAY", score: adjusted1X2.away }
    ].sort((a, b) => b.score - a.score);

    const bestOutcome = outcomes[0];
    const secondOutcome = outcomes[1];
    const gap = bestOutcome.score - secondOutcome.score;

    const sideHasNegativeFormSignal =
      bestOutcome.pick === "HOME"
        ? hasAnySignal([
            "home_form_decay",
            "ai_form_home_negative",
            "ai_form_home_poor"
          ])
        : bestOutcome.pick === "AWAY"
          ? hasAnySignal([
              "away_form_decay",
              "ai_form_away_negative",
              "ai_form_away_poor"
            ])
          : false;

    if (bestOutcome.pick === "HOME" || bestOutcome.pick === "AWAY") {
      const band = strictBand({
        score: bestOutcome.score,
        confidence: effectiveConfidence,
        readiness,
        high: { score: 0.78, confidence: 0.74, readiness: 0.78 },
        medium: { score: 0.72, confidence: 0.68, readiness: 0.70 }
      });

      if (gap >= (band === "HIGH" ? 0.22 : 0.16) && !sideHasNegativeFormSignal) {
        pushPick({
          market: "1X2",
          marketName: "1X2",
          pick: bestOutcome.pick,
          score: bestOutcome.score,
          band,
          policyReason: "strict_1x2_clear_side_edge"
        });
      }
    }

    if (bestOutcome.pick === "DRAW") {
      const maxDrawGap = Math.max(
        Math.abs(adjusted1X2.draw - adjusted1X2.home),
        Math.abs(adjusted1X2.draw - adjusted1X2.away)
      );

      if (
        adjusted1X2.draw >= 0.36 &&
        maxDrawGap <= 0.06 &&
        expectedTotalGoals >= 1.80 &&
        expectedTotalGoals <= 2.45 &&
        effectiveConfidence >= 0.76 &&
        readiness >= 0.80
      ) {
        pushPick({
          market: "1X2",
          marketName: "1X2",
          pick: "DRAW",
          score: adjusted1X2.draw,
          band: "HIGH",
          policyReason: "strict_draw_profile_high_only"
        });
      }
    }

  }

  const over25High =
    adjustedOver25 >= 0.72 &&
    expectedTotalGoals >= 2.90 &&
    effectiveConfidence >= 0.70 &&
    readiness >= 0.72 &&
    !hasGoalsBlocker &&
    (hasGoalSupport || expectedTotalGoals >= 3.00);

  const over25NearHighMedium =
    adjustedOver25 >= 0.68 &&
    expectedTotalGoals >= 2.75 &&
    effectiveConfidence >= 0.66 &&
    readiness >= 0.68 &&
    !hasGoalsBlocker &&
    (hasGoalSupport || expectedTotalGoals >= 2.95);

  const qualifiesOver25 =
    over25High || over25NearHighMedium;

  // O1.5: easy market, so panel only accepts HIGH and never accepts Under 1.5.
  if (
    adjustedOver15 >= 0.86 &&
    expectedTotalGoals >= 2.75 &&
    !qualifiesOver25 &&
    !hasGoalsBlocker &&
    effectiveConfidence >= 0.76 &&
    readiness >= 0.78
  ) {
    pushPick({
      market: "Over / Under 1.5",
      marketName: "Over / Under 1.5",
      pick: "Over 1.5",
      score: adjustedOver15,
      band: "HIGH",
      policyReason: "over15_high_only_under15_disabled"
    });
  }

  // O2.5: accepts HIGH plus only near-HIGH MEDIUM; weak MEDIUM stays out of the panel.
  if (qualifiesOver25) {
    pushPick({
      market: "Over / Under 2.5",
      marketName: "Over / Under 2.5",
      pick: "Over 2.5",
      score: adjustedOver25,
      band: over25High ? "HIGH" : "MEDIUM",
      policyReason: over25High
        ? "over25_strict_high"
        : "over25_near_high_medium_only"
    });
  }

  // O3.5: volatile market, conservative only. Under 3.5 is intentionally not generated here.
  if (
    adjustedOver35 >= 0.80 &&
    expectedTotalGoals >= 3.35 &&
    hasStrongGoalSupport &&
    !hasGoalsBlocker &&
    effectiveConfidence >= 0.74 &&
    readiness >= 0.78
  ) {
    pushPick({
      market: "Over / Under 3.5",
      marketName: "Over / Under 3.5",
      pick: "Over 3.5",
      score: adjustedOver35,
      band: adjustedOver35 >= 0.86 && effectiveConfidence >= 0.78 ? "HIGH" : "MEDIUM",
      policyReason: "over35_conservative"
    });
  }

  // BTTS YES: requires explicit BTTS/attack support and rejects defensive/no-BTTS profiles.
  if (
    adjustedBtts >= 0.72 &&
    hasBttsSupport &&
    !hasBttsBlocker &&
    effectiveConfidence >= 0.68 &&
    readiness >= 0.70
  ) {
    pushPick({
      market: "BTTS",
      marketName: "BTTS",
      pick: "BTTS YES",
      score: adjustedBtts,
      band: adjustedBtts >= 0.78 && effectiveConfidence >= 0.74 && readiness >= 0.78 ? "HIGH" : "MEDIUM",
      policyReason: "btts_strict_support_no_blocker"
    });
  }

  // DC: fallback only. It must not override stronger statistical value markets.
  if (
    Number.isFinite(adjusted1X2.home) &&
    Number.isFinite(adjusted1X2.draw) &&
    Number.isFinite(adjusted1X2.away)
  ) {
    const strongGoalMarketProfile =
      qualifiesOver25 ||
      (
        adjustedOver35 >= 0.80 &&
        expectedTotalGoals >= 3.35 &&
        hasStrongGoalSupport &&
        !hasGoalsBlocker &&
        effectiveConfidence >= 0.74 &&
        readiness >= 0.78
      );

    const dc1xScore = adjusted1X2.home + adjusted1X2.draw;
    const dcx2Score = adjusted1X2.draw + adjusted1X2.away;
    const dc12Score = adjusted1X2.home + adjusted1X2.away;

    const hasPrimaryValuePick = items.some(p =>
      p?.market === "1X2" ||
      p?.market === "Over / Under 2.5" ||
      p?.market === "Over / Under 3.5" ||
      p?.market === "Over / Under 1.5" ||
      p?.market === "BTTS"
    );

    const dcFallbackBlocked = hasPrimaryValuePick || strongGoalMarketProfile;

    if (
      !dcFallbackBlocked &&
      adjusted1X2.away <= 0.16 &&
      adjusted1X2.home >= 0.60 &&
      adjusted1X2.draw >= 0.23 &&
      dc1xScore >= 0.84 &&
      effectiveConfidence >= 0.76 &&
      readiness >= 0.80
    ) {
      pushPick({
        market: "DC",
        marketName: "Double Chance",
        pick: "1X",
        score: dc1xScore,
        band: dc1xScore >= 0.88 && effectiveConfidence >= 0.80 && readiness >= 0.84 ? "HIGH" : "MEDIUM",
        policyReason: "dc_away_strict_near_excluded_draw_live_fallback"
      });
    }

    if (
      !dcFallbackBlocked &&
      adjusted1X2.home <= 0.16 &&
      adjusted1X2.away >= 0.60 &&
      adjusted1X2.draw >= 0.23 &&
      dcx2Score >= 0.84 &&
      effectiveConfidence >= 0.76 &&
      readiness >= 0.80
    ) {
      pushPick({
        market: "DC",
        marketName: "Double Chance",
        pick: "X2",
        score: dcx2Score,
        band: dcx2Score >= 0.88 && effectiveConfidence >= 0.80 && readiness >= 0.84 ? "HIGH" : "MEDIUM",
        policyReason: "dc_home_strict_near_excluded_draw_live_fallback"
      });
    }

    // 12 is a high-risk no-draw market. It is allowed only as a rare fallback.
    if (
      !dcFallbackBlocked &&
      adjusted1X2.draw <= 0.12 &&
      adjusted1X2.home >= 0.40 &&
      adjusted1X2.away >= 0.40 &&
      Math.abs(adjusted1X2.home - adjusted1X2.away) <= 0.12 &&
      dc12Score >= 0.88 &&
      expectedTotalGoals >= 2.85 &&
      hasStrongGoalSupport &&
      !hasGoalsBlocker &&
      effectiveConfidence >= 0.80 &&
      readiness >= 0.82
    ) {
      pushPick({
        market: "DC",
        marketName: "Double Chance",
        pick: "12",
        score: dc12Score,
        band: "HIGH",
        policyReason: "dc12_rare_draw_almost_removed_open_goal_fallback"
      });
    }
  }

  return items;
}

function normalizeValueTeamKey(name) {
  return String(name || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(fc|cf|sc|afc|ac|cd|fk|sk|nk|sv|if|bk|club|deportivo|futbol|football|soccer)\b/g, "")
    .replace(/[^a-z0-9]/g, "")
    .trim();
}

export function dedupeValuePicks(picks) {
  const bestByKey = new Map();

  for (const p of Array.isArray(picks) ? picks : []) {
    const homeKey = normalizeValueTeamKey(p.homeTeam || p.home || "");
    const awayKey = normalizeValueTeamKey(p.awayTeam || p.away || "");
    const kickoffKey = String(p.kickoff || "");
    const marketKey = String(p.market || p.marketName || "");
    const dedupeKey = `${homeKey}|${awayKey}|${kickoffKey}|${marketKey}`;

    const existing = bestByKey.get(dedupeKey);

    if (!existing) {
      bestByKey.set(dedupeKey, p);
      continue;
    }

    const existingScore = Number(existing.score || 0);
    const nextScore = Number(p.score || 0);

    if (nextScore > existingScore) {
      bestByKey.set(dedupeKey, p);
    }
  }

  return Array.from(bestByKey.values());
}

function clamp01(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  if (x < 0) return 0;
  if (x > 1) return 1;
  return x;
}

function applyIntelligenceToValue(value, intelligence) {
  if (!value || !intelligence?.ok) {
    return value;
  }

  const mode = String(intelligence?.coverage?.mode || "fallback").toLowerCase();

  if (mode === "fallback") {
    return {
      ...value,
      intelligence: {
        applied: false,
        mode,
        reason: "fallback_coverage"
      }
    };
  }

  const multiplier = mode === "full" ? 1.0 : 0.5;

  let homeWinScore = Number(value.homeWinScore ?? 0);
  let drawScore = Number(value.drawScore ?? 0);
  let awayWinScore = Number(value.awayWinScore ?? 0);
  let over25Score = Number(value.over25Score ?? 0);
  let bttsScore = Number(value.bttsScore ?? 0);

  const signals = Array.isArray(intelligence?.signals) ? intelligence.signals : [];
  const finalAssessment = intelligence?.finalAssessment || {};
  const standingsContext = intelligence?.standingsContext || {};

  if (finalAssessment.lean === "home") {
    homeWinScore += 0.05 * multiplier;
    drawScore -= 0.02 * multiplier;
  } else if (finalAssessment.lean === "away") {
    awayWinScore += 0.05 * multiplier;
    drawScore -= 0.02 * multiplier;
  } else if (finalAssessment.lean === "draw") {
    drawScore += 0.05 * multiplier;
  }

  if (signals.includes("attack_support")) {
    over25Score += 0.04 * multiplier;
    bttsScore += 0.03 * multiplier;
  }

  if (signals.includes("defensive_resilience")) {
    over25Score -= 0.03 * multiplier;
    bttsScore -= 0.02 * multiplier;
    drawScore += 0.02 * multiplier;
  }

  if (signals.includes("home_form_edge")) {
    homeWinScore += 0.04 * multiplier;
  }

  if (signals.includes("away_form_edge")) {
    awayWinScore += 0.04 * multiplier;
  }

  if (signals.includes("motivation_pressure_high")) {
    homeWinScore += Number(standingsContext?.homePressure || 0) * 0.02 * multiplier;
    awayWinScore += Number(standingsContext?.awayPressure || 0) * 0.02 * multiplier;
  }

  return {
    ...value,
    homeWinScore: clamp01(homeWinScore),
    drawScore: clamp01(drawScore),
    awayWinScore: clamp01(awayWinScore),
    over25Score: clamp01(over25Score),
    bttsScore: clamp01(bttsScore),
    intelligence: {
      applied: true,
      mode,
      coverage: intelligence?.coverage || null,
      signals
    }
  };
}

// ------------------------------
export async function buildValueDay(date, { rebuild = false, env, opponentAdjusted = false, outputPath = null, auditPath = null, prospectiveOnly = false, computeOnly = false, autonomousResearch = false, commonFormAsOfMs = null, decisionEvidenceFactory = createValueDecisionEvidence, buildUniverse = buildValueFixtureUniverse } = {}) {
  if (autonomousResearch && (!computeOnly || opponentAdjusted)) throw new Error("autonomous_research_requires_primary_compute_only");
  const autonomousResearchRows = [];
  if (computeOnly && (!rebuild || !prospectiveOnly || outputPath || auditPath)) {
    throw new Error("invalid_compute_only_options");
  }
  const season = currentSeason();
  const cacheKey = `${season}:${date}:${opponentAdjusted ? "a2" : "a"}`;

  if (!rebuild && __valueDayCache.has(cacheKey)) {
    return __valueDayCache.get(cacheKey);
  }

  // ------------------------------
  // SNAPSHOT GUARD (FILE CACHE)
  // ------------------------------
  if (!rebuild) {
    try {
      const file = resolveDataPath("value", `${date}.json`);

      if (fs.existsSync(file)) {
        const raw = fs.readFileSync(file, "utf-8");
        const parsed = JSON.parse(raw);
        const parsedPicks = Array.isArray(parsed?.picks) ? parsed.picks : [];

        const currentFixtureIds = new Set(
          canonicalFixturesForDay(date)
            .map(f => String(f?.canonicalId || f?.matchId || f?.id || ""))
            .filter(Boolean)
        );
        const filteredPicks = currentFixtureIds.size > 0
          ? parsedPicks.filter(p => currentFixtureIds.has(String(p?.matchId || "")))
          : parsedPicks;

        if (filteredPicks.length !== parsedPicks.length) {
          console.log("[value] cached snapshot orphan picks removed", {
            date,
            before: parsedPicks.length,
            after: filteredPicks.length,
            removed: parsedPicks.length - filteredPicks.length
          });
        }

        const normalized = {
          ok: true,
          date: parsed.date || date,
          createdAt: parsed.createdAt ?? null,
          updatedAt: parsed.updatedAt ?? null,
          count: filteredPicks.length,
          picks: filteredPicks
        };

        if (filteredPicks.length > 0) {
          __valueDayCache.set(cacheKey, normalized);

          console.log("[value] snapshot hit", {
            date,
            count: filteredPicks.length
          });

          return normalized;
        }

        console.log("[value] snapshot empty -> recompute", { date });
      }
    } catch (e) {
      console.log("[value] snapshot read failed", e?.message || e);
    }
  }
  const now = Date.now();
  if (commonFormAsOfMs !== null && (!computeOnly || !prospectiveOnly || !Number.isSafeInteger(commonFormAsOfMs) || commonFormAsOfMs < 0 || commonFormAsOfMs > now)) {
    throw new Error("invalid_common_form_cutoff");
  }

  const valueUniverse =
    buildUniverse(date);

  const sourceMatches =
    valueUniverse.fixtures;

  const inputSource =
    sourceMatches.length > 0
      ? "canonical_fixtures"
      : "empty";

  if (sourceMatches.length === 0) {
    console.log("[value] no canonical fixture input; deploy snapshot fallback disabled", {
      date,
      rebuild
    });
  }

  // Every canonical fixture enters Plan A evaluation.
  // Existing Plan A eligibility rules remain below as algorithmic rejections.
  const matches =
    sourceMatches;

  // AUDIT (observability only). Recompute — never re-decide — why each canonical
  // fixture did/didn't reach evaluation, using the SAME predicates as the filter
  // above. This array and the loop counters below feed value-audit.json; they
  // do not touch `matches`, `picks`, or any score.
  const auditRejections = [];
  const auditIdOf = m => String(m?.canonicalId || m?.matchId || m?.id || "").trim() || null;
  for (const m of sourceMatches) {
    if (!isPlayable(m)) { auditRejections.push({ matchId: auditIdOf(m), reason: "not_playable" }); continue; }
    if (rebuild) continue; // eligible under rebuild semantics
    if (!isPreMatchFixtureStatus(m)) {
      auditRejections.push({
        matchId: auditIdOf(m),
        reason: "not_pre_status",
        status: String(m?.status || "").toUpperCase(),
        statusType: String(m?.statusType || "").toUpperCase(),
        rawStatus: String(m?.rawStatus || "").toUpperCase()
      });
      continue;
    }
    if (!(new Date(m?.kickoffUtc || 0).getTime() > now)) {
      auditRejections.push({ matchId: auditIdOf(m), reason: "kickoff_passed" });
    }
  }

  const resources = await getSeasonResources(season, rebuild);
  const { priors } = resources;
  // Only the existing prospective publication path may consume observations
  // acquired today. Historical rebuilds keep their original input boundary.
  const indexes = prospectiveOnly
    ? (await import('./prospective-value-form-view.js')).prospectiveValueFormView(resources.indexes, season, commonFormAsOfMs ?? now)
    : resources.indexes;
  const inputEvidence = decisionEvidenceFactory(date, opponentAdjusted ? "plan-a2" : "plan-a", {
    canonicalFixtures: sourceMatches,
    indexes,
    priors
  });

  const picks = [];
  const intelligenceContext = createMatchIntelligenceContext(season);
  const modifierContext = createValueModifierContext();
  const evaluatedFixtureIds = new Set();
  const fixturesWithCandidateMarkets = new Set();

  for (const match of matches) {
    const evaluatedFixtureId =
      auditIdOf(match);

    if (evaluatedFixtureId) {
      evaluatedFixtureIds.add(
        evaluatedFixtureId
      );
    }

    if (prospectiveOnly && isPlayable(match) &&
        (!isPreMatchFixtureStatus(match) || !Number.isFinite(Date.parse(match.kickoffUtc)) || Date.parse(match.kickoffUtc) <= Date.now() + 60000)) {
      auditRejections.push({ matchId: evaluatedFixtureId, reason: 'prospective_publication_window_closed' });
      continue;
    }

    try {
      if (!isPlayable(match)) {
        // The pre-audit pass already owns the single terminal rejection for
        // non-playable fixtures. Do not emit the same outcome twice here: the
        // evaluation-accounting invariant requires exactly one terminal
        // outcome per canonical fixture.
        continue;
      }

      if (
        !rebuild &&
        !isPreMatchFixtureStatus(match)
      ) {
        continue;
      }

      if (!rebuild) {
        const kickoffTs =
          new Date(
            match?.kickoffUtc || 0
          ).getTime();

        if (!(kickoffTs > now)) {
          continue;
        }
      }

      const details = readDetailsSnapshot(date, match.canonicalId, match.matchId);
      const fixtureContextReceipt = inputEvidence.capture("fixture_context", { fixture: match, details }, evaluatedFixtureId);
      const matchProfile = details?.researchedFacts?.matchProfile || null;

            const competitionContext =
              details?.researchedFacts?.competitionContext || null;

            const competitionData = competitionContext?.data || {};

                  const intelligence = await buildMatchIntelligence(match, { season, context: intelligenceContext });

                  const engineInput = {
                      ...match,
                      kickoff: match.kickoffUtc,
                      season,
                      contextIntelligence: {
                        ...competitionData,
                        competitionContext,
                        refereeProfile: details?.researchedFacts?.refereeProfile || null,
                        teamNews: details?.researchedFacts?.teamNews || null,
                        expectedLineups: details?.researchedFacts?.expectedLineups || null,
                        headToHead: details?.researchedFacts?.headToHead || null,
                        formGuide: details?.researchedFacts?.formGuide || null,
                        matchProfile,
                        signals: details?.aiContext?.signals || [],
                        matchIntelligence: intelligence
                      }
                    };
                  const engineArgumentsReceipt = inputEvidence.capture("engine_arguments", { input: engineInput, intelligence }, evaluatedFixtureId);
                  const value = await evaluateMatchValue(engineInput, { season, indexes, priors, modifierContext, returnNullDiagnostics: true,
                    ...(autonomousResearch ? { onAutonomousResearch: research => {
                      // The existing details and evidence receipts are the only extra inputs.
                      // No second data acquisition, no A2 output dependency. Diagnostic failure cannot invalidate A.
                      let boundaryEvidence = null;
                      try {
                        const statisticalBoundaryReceipt = research?.status === "RESEARCH_ONLY" && research?.variants?.combined
                          ? inputEvidence.capture("autonomous_boundary_metrics", { metrics: research.metrics, probabilities: research.variants.combined.probabilities }, evaluatedFixtureId)
                          : null;
                        boundaryEvidence = captureAutonomousBoundary({fixture: match, details, observedAt: new Date().toISOString(), research, fixtureContextReceipt, engineArgumentsReceipt, statisticalBoundaryReceipt});
                      } catch { /* unavailable evidence stays unavailable */ }
                      autonomousResearchRows.push({ canonicalMatchId: evaluatedFixtureId, research: boundaryEvidence ? {...research, boundaryEvidence} : research });
                    } } : {}) });
                  // The evaluator also loads input.ai internally. Capture the
                  // argument after that load as well as the returned value.
                  inputEvidence.capture("engine_returned", { input: engineInput, value }, evaluatedFixtureId);

      if (!value || value.__valueNullDiagnostic === true) {
        auditRejections.push({
          matchId: auditIdOf(match),
          // Keep the existing terminal decision and aggregate reason stable.
          // The optional engine diagnostic explains the null without re-scoring.
          reason: "no_value_signal",
          ...(value?.__valueNullDiagnostic === true
            ? {
                valueNullReason: value.reason,
                minimumRecentSample: value.minimumRecentSample
              }
            : {})
        });
        continue;
      }

      const enrichedValue =
        applyIntelligenceToValue(
          value,
          intelligence
        );

      const profileBundle = opponentAdjusted
        ? loadOpponentAdjustedProfiles(
            String(match?.leagueSlug || ""),
            String(match?.homeTeam || ""),
            String(match?.awayTeam || "")
          )
        : null;

      const profileAdjustedValue = opponentAdjusted
        ? adjustPlanAValue(enrichedValue, profileBundle?.home, profileBundle?.away)
        : enrichedValue;

      const finalValue =
        applyMatchProfileToValue(
          profileAdjustedValue,
          matchProfile
        );

      const expandedMarkets =
        expandValueMarkets(
          match,
          finalValue
        );
      inputEvidence.capture("market_expansion", {
        opponentProfiles: profileBundle,
        finalValue,
        expandedMarkets
      }, evaluatedFixtureId);

      if (
        !Array.isArray(expandedMarkets) ||
        expandedMarkets.length === 0
      ) {
        auditRejections.push({
          matchId:
            evaluatedFixtureId,
          reason:
            "value_object_without_expandable_market",
          score:
            Number.isFinite(
              Number(finalValue?.score)
            )
              ? Number(finalValue.score)
              : null,
          band:
            finalValue?.band ||
            null,
          market:
            finalValue?.market ||
            null,
          pick:
            finalValue?.pick ||
            null
        });

        continue;
      }

      if (evaluatedFixtureId) {
        fixturesWithCandidateMarkets.add(
          evaluatedFixtureId
        );
      }

      picks.push(
        ...expandedMarkets
      );
    } catch (err) {
      if (err?.code === "VALUE_DECISION_EVIDENCE_FAILED") {
        checkpointHistoryIfRequired(date, "value-decision-evidence-failed");
        throw err;
      }
      auditRejections.push({ matchId: auditIdOf(match), reason: "evaluation_error", error: err?.message || String(err) });
      console.log("[value] match failed", {
        date,
        matchId: match?.matchId,
        homeTeam: match?.homeTeam,
        awayTeam: match?.awayTeam,
        error: err?.message || String(err)
      });
    }
  }
 
  const dedupedPicks = dedupeValuePicks(picks);
  
  dedupedPicks.sort((a, b) => {
    const bandRank = { HIGH: 3, MEDIUM: 2, LOW: 1 };

    const bandDiff = (bandRank[b.band] || 0) - (bandRank[a.band] || 0);
    if (bandDiff !== 0) return bandDiff;

    return (b.score || 0) - (a.score || 0);
  });


  const result = {
    ok: true,
    date,
    source: opponentAdjusted ? "canonical_fixtures_opponent_adjusted" : inputSource,
    planId: opponentAdjusted ? "plan-a2" : "plan-a",
    outputMode: opponentAdjusted ? "plan-a2-observation" : "production",
    count: dedupedPicks.length,
    picks: dedupedPicks,
    fixtureUniverse:
      valueFixtureUniverseContract(
        valueUniverse
      )
  };

  const computedSnapshot = computeOnly ? buildValueSnapshotPayload(date, result) : null;

  // Production value-audit (rejection ledger) — observability only, derived from
  // the counters gathered above; does not affect `result`/picks in any way.
  const rejectionByReason = {};

  for (const r of auditRejections) {
    rejectionByReason[r.reason] =
      (
        rejectionByReason[
          r.reason
        ] || 0
      ) + 1;
  }

  const terminalOutcomeIds =
    new Set([
      ...auditRejections
        .map(row =>
          String(
            row?.matchId || ""
          ).trim()
        )
        .filter(Boolean),

      ...fixturesWithCandidateMarkets
    ]);

  const unaccountedFixtureIds =
    [...evaluatedFixtureIds]
      .filter(id =>
        !terminalOutcomeIds.has(id)
      )
      .sort();

  const duplicateOutcomeIds =
    [...evaluatedFixtureIds]
      .filter(id => {
        const rejectionCount =
          auditRejections.filter(
            row =>
              String(
                row?.matchId || ""
              ).trim() === id
          ).length;

        const candidateCount =
          fixturesWithCandidateMarkets
            .has(id)
              ? 1
              : 0;

        return (
          rejectionCount +
          candidateCount
        ) > 1;
      })
      .sort();

  const evaluationAccounting = {
    evaluatedFixtureCount:
      evaluatedFixtureIds.size,

    rejectedFixtureCount:
      new Set(
        auditRejections
          .map(row =>
            String(
              row?.matchId || ""
            ).trim()
          )
          .filter(Boolean)
      ).size,

    fixturesWithCandidateMarkets:
      fixturesWithCandidateMarkets.size,

    terminalOutcomeCount:
      terminalOutcomeIds.size,

    unaccountedFixtureCount:
      unaccountedFixtureIds.length,

    duplicateOutcomeCount:
      duplicateOutcomeIds.length,

    unaccountedFixtureIds:
      unaccountedFixtureIds.slice(
        0,
        100
      ),

    duplicateOutcomeIds:
      duplicateOutcomeIds.slice(
        0,
        100
      )
  };

  const audit = {
    ok: true,
    date,
    policyVersion: STRICT_VALUE_POLICY_VERSION,
    decisionInputEvidence: inputEvidence.summary(),
    modelInputLoadStatus: {
      historyIndexFoundationGate: indexes?.foundationGate || null,
      modelPriorsFoundationGate: priors?.foundationGate || null,
      interpretation: "Null gates mean these runtime objects loaded without a reported foundation block; per-fixture sufficiency is recorded separately."
    },
    source: opponentAdjusted ? "canonical_fixtures_opponent_adjusted" : inputSource,
    planId: opponentAdjusted ? "plan-a2" : "plan-a",
    outputMode: opponentAdjusted ? "plan-a2-observation" : "production",
    sourceContract: {
      canonicalOnly: inputSource === "canonical_fixtures",
      deploySnapshotInput: false,
      realBookmakerOddsUsed: false
    },
    generatedAt: new Date().toISOString(),
    fixtureUniverse:
      valueFixtureUniverseContract(
        valueUniverse
      ),
    evaluationAccounting,
    universe: {
      fixturesSeen: sourceMatches.length,
      eligibleEvaluated: matches.length,
      candidateMarkets: picks.length,
      approved: dedupedPicks.length,
      supersededOrDeduped: Math.max(0, picks.length - dedupedPicks.length)
    },
    rejections: {
      total: auditRejections.length,
      byReason: rejectionByReason,
      details: auditRejections,
      complete: true,
      sampleLimit: 100,
      sample: auditRejections.slice(0, 100)
    }
  };
  if (
    evaluationAccounting
      .unaccountedFixtureCount !== 0 ||
    evaluationAccounting
      .duplicateOutcomeCount !== 0 ||
    evaluationAccounting
      .terminalOutcomeCount !==
      evaluationAccounting
        .evaluatedFixtureCount
  ) {
    const accountingError =
      new Error(
        "PLAN_A_EVALUATION_ACCOUNTING_FAILED"
      );

    accountingError.details =
      evaluationAccounting;

    throw accountingError;
  }

  if (computeOnly) {
    return { result: computedSnapshot, audit, ...(autonomousResearch ? { autonomousResearch: { status: "RESEARCH_ONLY_NOT_POLICY_APPROVED", rows: autonomousResearchRows } } : {}) };
  }

  try {
    writeValueAudit(date, audit, auditPath);
  } catch (e) {
    checkpointHistoryIfRequired(date, "value-audit-write-failed");
    throw e;
  }

  // Only expose a completed candidate after accounting and audit succeed.
  writeValueSnapshot(date, result, outputPath);
  __valueDayCache.set(cacheKey, result);

  checkpointHistoryIfRequired(date, opponentAdjusted ? "plan-a2-value-built" : "plan-a-value-built");
  return result;
}
function applyMatchProfileToValue(value, matchProfile) {
  if (!value || !matchProfile?.data) return value;

  const data = matchProfile.data;

  const homeForm = Number(data?.seasonFormLast5?.home?.record?.points || 0);
  const awayForm = Number(data?.seasonFormLast5?.away?.record?.points || 0);

  const homePos = Number(data?.standings?.home?.position || 0);
  const awayPos = Number(data?.standings?.away?.position || 0);

  const h2hEdge = data?.h2hLast5?.trend?.edge || null;
  const h2hGoalPattern = data?.h2hLast5?.trend?.goalPattern || null;

  let homeWin = Number(value.homeWinScore ?? value.homeWin ?? value.home ?? 0);
  let awayWin = Number(value.awayWinScore ?? value.awayWin ?? value.away ?? 0);
  let over25 = Number(value.over25Score || 0);
  let btts = Number(value.bttsScore || 0);

  const appliedReasons = [];
  const PROFILE_IMPACT_MULTIPLIER = 0.55;
  const PROFILE_MAX_NET_BOOST = 0.055;

  if (!matchProfile?.data) {
    console.log("[matchProfile] missing data", matchProfile);
  }

  if (homeForm > awayForm + 2) {
    homeWin += 0.04 * PROFILE_IMPACT_MULTIPLIER;
    appliedReasons.push({
      code: "match_profile_home_form_edge",
      impact: 0.04 * PROFILE_IMPACT_MULTIPLIER,
      note: `MatchProfile last5 points: home ${homeForm}, away ${awayForm}`
    });
  } else if (awayForm > homeForm + 2) {
    awayWin += 0.04 * PROFILE_IMPACT_MULTIPLIER;
    appliedReasons.push({
      code: "match_profile_away_form_edge",
      impact: 0.04 * PROFILE_IMPACT_MULTIPLIER,
      note: `MatchProfile last5 points: home ${homeForm}, away ${awayForm}`
    });
  }

  if (homePos && awayPos) {
    const gap = awayPos - homePos;

    if (gap >= 5) {
      homeWin += 0.05 * PROFILE_IMPACT_MULTIPLIER;
      appliedReasons.push({
        code: "match_profile_home_table_edge",
        impact: 0.05 * PROFILE_IMPACT_MULTIPLIER,
        note: `MatchProfile table positions: home #${homePos}, away #${awayPos}`
      });
    } else if (gap <= -5) {
      awayWin += 0.05 * PROFILE_IMPACT_MULTIPLIER;
      appliedReasons.push({
        code: "match_profile_away_table_edge",
        impact: 0.05 * PROFILE_IMPACT_MULTIPLIER,
        note: `MatchProfile table positions: home #${homePos}, away #${awayPos}`
      });
    }
  }

  if (h2hEdge === "home") {
    homeWin += 0.02 * PROFILE_IMPACT_MULTIPLIER;
    appliedReasons.push({
      code: "match_profile_h2h_home_edge",
      impact: 0.02 * PROFILE_IMPACT_MULTIPLIER,
      note: "MatchProfile H2H trend leans home"
    });
  } else if (h2hEdge === "away") {
    awayWin += 0.02 * PROFILE_IMPACT_MULTIPLIER;
    appliedReasons.push({
      code: "match_profile_h2h_away_edge",
      impact: 0.02 * PROFILE_IMPACT_MULTIPLIER,
      note: "MatchProfile H2H trend leans away"
    });
  }

  if (h2hGoalPattern === "overlean") {
    over25 += 0.04 * PROFILE_IMPACT_MULTIPLIER;
    btts += 0.03 * PROFILE_IMPACT_MULTIPLIER;
    appliedReasons.push({
      code: "match_profile_h2h_overlean",
      impact: 0.04 * PROFILE_IMPACT_MULTIPLIER,
      note: "MatchProfile H2H goal pattern leans over"
    });
  } else if (h2hGoalPattern === "underlean") {
    over25 -= 0.03 * PROFILE_IMPACT_MULTIPLIER;
    btts -= 0.02 * PROFILE_IMPACT_MULTIPLIER;
    appliedReasons.push({
      code: "match_profile_h2h_underlean",
      impact: -0.03 * PROFILE_IMPACT_MULTIPLIER,
      note: "MatchProfile H2H goal pattern leans under"
    });
  }

  if (data?.playerUsage?.home?.coreStarters?.length >= 6) {
    homeWin += 0.02 * PROFILE_IMPACT_MULTIPLIER;
    appliedReasons.push({
      code: "match_profile_home_usage_stability",
      impact: 0.02 * PROFILE_IMPACT_MULTIPLIER,
      note: "Home player-usage core starters available"
    });
  }

  if (data?.playerUsage?.away?.coreStarters?.length >= 6) {
    awayWin += 0.02 * PROFILE_IMPACT_MULTIPLIER;
    appliedReasons.push({
      code: "match_profile_away_usage_stability",
      impact: 0.02 * PROFILE_IMPACT_MULTIPLIER,
      note: "Away player-usage core starters available"
    });
  }

  const nextSignals = Array.isArray(value.signals) ? [...value.signals] : [];
  if (appliedReasons.length > 0) {
    nextSignals.push("match_profile_applied");
  }

  const originalHomeWin = Number(value.homeWinScore ?? value.homeWin ?? value.home ?? 0);
  const originalAwayWin = Number(value.awayWinScore ?? value.awayWin ?? value.away ?? 0);
  const originalOver25 = Number(value.over25Score ?? 0);
  const originalBtts = Number(value.bttsScore ?? 0);

  const capBoost = (next, original) => {
    const delta = next - original;

    if (delta > PROFILE_MAX_NET_BOOST) {
      return original + PROFILE_MAX_NET_BOOST;
    }

    if (delta < -PROFILE_MAX_NET_BOOST) {
      return original - PROFILE_MAX_NET_BOOST;
    }

    return next;
  };

  homeWin = capBoost(homeWin, originalHomeWin);
  awayWin = capBoost(awayWin, originalAwayWin);
  over25 = capBoost(over25, originalOver25);
  btts = capBoost(btts, originalBtts);

  return {
    ...value,
    homeWinScore: clamp01(homeWin),
    awayWinScore: clamp01(awayWin),
    over25Score: clamp01(over25),
    bttsScore: clamp01(btts),
    signals: [...new Set(nextSignals)],
    meta: {
      ...(value.meta || {}),
      matchProfileApplied: appliedReasons.length > 0,
      matchProfileConfidence: matchProfile.confidence || 0,
      matchProfileReasons: appliedReasons
    }
  };
}

const isCliRun =
  process.argv[1] &&
  import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, "/")}`).href;

if (isCliRun) {
  const date = process.argv[2];

  if (!date) {
    console.error("[build-value-day] missing date argument");
    process.exit(1);
  }

  buildValueDay(date, { rebuild: true })
    .then(result => {
      console.log("[build-value-day] done", {
        ok: result?.ok,
        date: result?.date,
        count: result?.count
      });
    })
    .catch(error => {
      console.error("[build-value-day] fatal", error);
      process.exit(1);
    });
}
