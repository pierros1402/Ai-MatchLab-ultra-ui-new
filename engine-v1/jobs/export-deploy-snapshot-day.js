import fs from "fs";
import { assertArchivedValueRelease } from "../core/archived-value-release.js";
import path from "path";
import { resolveDataPath, ensureDir } from "../storage/data-root.js";
import {
  canonicalFileSha256,
  computeDeploySnapshotManifestHash,
  validateDeploySnapshotManifest
} from "../core/deploy-snapshot-release-contract.js";
import { fixturesForSnapshotDay, normalizeMatchId } from "../core/day-fixture-universe.js";
import {
  ensureDetailsForFixtures,
  enrichFixtureRowsFromDisplaySnapshot
} from "./build-details-day.js";
import {
  synchronizeDetailStatusState
} from "../core/detail-status-sync.js";
import {
  evaluateFrozenValueFixtureBinding,
  isFrozenPlanAPublication
} from "../core/frozen-value-release-contract.js";
import {
  buildValueFixtureUniverse,
  valueFixtureUniverseContract
} from "../core/value-fixture-universe.js";
import {
  resolvePlanAPublicationPayload
} from "../value/plan-a-publication-authority.js";
import {
  buildPlanCShadowExportAudit,
  readPlanCShadowDay,
  validatePlanCShadowExportPayload,
  validatePlanCShadowPreservedAudit
} from "../value/plan-c-shadow-export.js";

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (err) {
    return fallback;
  }
}

function writeJsonStable(filePath, payload) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
}

function bytesOfFile(filePath) {
  try {
    return fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
  } catch {
    return 0;
  }
}

export function canonicalDetailBytesOfFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return 0;

    const text = fs.readFileSync(filePath, "utf8");

    return Buffer.byteLength(
      text.replace(/\r\n?/g, "\n"),
      "utf8"
    );
  } catch {
    return 0;
  }
}

function mb(bytes) {
  return Number((Number(bytes || 0) / 1024 / 1024).toFixed(2));
}

function parseArtifactTime(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;

  const text = String(value || "").trim();
  if (!text) return null;

  if (/^\d+(?:\.\d+)?$/u.test(text)) {
    const numeric = Number(text);
    return Number.isFinite(numeric) ? numeric : null;
  }

  const t = Date.parse(text);
  return Number.isFinite(t) ? t : null;
}

function maxArtifactTime(...values) {
  const times = values.map(parseArtifactTime).filter(Number.isFinite);
  return times.length ? Math.max(...times) : null;
}

function latestCanonicalFixtureUpdatedAt(dayKey) {
  const dir = resolveDataPath("canonical-fixtures", dayKey);
  if (!fs.existsSync(dir)) return null;

  let latest = null;
  for (const name of fs.readdirSync(dir).filter(file => file.endsWith(".json"))) {
    const payload = readJsonSafe(path.join(dir, name), null);
    const at = parseArtifactTime(payload?.updatedAt);
    if (Number.isFinite(at) && (latest === null || at > latest)) latest = at;
  }
  return latest;
}


function resolveManifestTargetFixtureGate(fixturesSnapshot) {
  const staticMinTargetFixtures = Number(process.env.DAILY_INGEST_MIN_TARGET_FIXTURES || 45);
  const normalizedStaticMinTargetFixtures = Number.isFinite(staticMinTargetFixtures) && staticMinTargetFixtures > 0
    ? staticMinTargetFixtures
    : 45;
  const canonicalFixtures = Number(fixturesSnapshot?.canonicalFixtureCount || 0);

  if (canonicalFixtures > 0) {
    // Mirror run-daily-cycle's low-volume grace: min(95% floor, canonical-3)
    // so a summer day with ~15 fixtures isn't blocked by 2-3 dropped rows while
    // high-volume days keep the strict 95% floor. Keep both gates in sync.
    const canonicalFloor = Math.max(
      1,
      Math.min(Math.floor(canonicalFixtures * 0.95), canonicalFixtures - 3)
    );

    return {
      staticMinTargetFixtures: normalizedStaticMinTargetFixtures,
      minTargetFixtures: Math.min(normalizedStaticMinTargetFixtures, canonicalFloor),
      minTargetFixtureSource: "canonical_coverage",
      canonicalCoverageFixtureCount: canonicalFixtures
    };
  }

  return {
    staticMinTargetFixtures: normalizedStaticMinTargetFixtures,
    minTargetFixtures: normalizedStaticMinTargetFixtures,
    minTargetFixtureSource: "static",
    canonicalCoverageFixtureCount: null
  };
}

// A valid value artifact is NOT the same as a non-empty one: a 0-pick day
// where the engine ran and rejected every candidate is a legitimate result
// and must never be downgraded to missing_local_value_file.
function isValidValueArtifact(payload) {
  return Boolean(
    payload &&
    typeof payload === "object" &&
    payload.ok !== false &&
    Array.isArray(payload.picks) &&
    String(payload.source || "") !== "missing_local_value_file"
  );
}

export function selectValueArtifactForSnapshot({
  currentPayload,
  snapshotPayload,
  preserveValue = false
} = {}) {
  if (
    preserveValue === true &&
    isValidValueArtifact(snapshotPayload)
  ) {
    return snapshotPayload;
  }

  return currentPayload;
}

export function validatedPersistedSnapshotValueArtifact(
  payload,
  dayKey = ""
) {
  const label = String(dayKey || "unknown");

  if (
    !payload ||
    typeof payload !== "object" ||
    !Array.isArray(payload.picks)
  ) {
    throw new Error(
      `snapshot_value_invalid_after_export:${label}`
    );
  }

  const declaredCount = payload.count;
  const actualCount = payload.picks.length;

  if (
    !Number.isInteger(declaredCount) ||
    declaredCount < 0 ||
    declaredCount !== actualCount
  ) {
    throw new Error(
      `snapshot_value_count_mismatch_after_export:${label}:declared=${String(declaredCount)}:actual=${actualCount}`
    );
  }

  return payload;
}


const HISTORICAL_RECOVERY_SENTINEL_SOURCE =
  "historical_missing_observation_recovery_sentinel";

function cleanRecoveryContractValue(value) {
  return String(value ?? "").trim();
}

function normalizedRecoveryFixtureUniverse(
  universe
) {
  if (
    !universe ||
    typeof universe !== "object"
  ) {
    return null;
  }

  const canonicalIds =
    Array.isArray(universe?.canonicalIds)
      ? universe.canonicalIds.map(
          cleanRecoveryContractValue
        )
      : [];

  const count =
    Number(universe?.count);

  const hash =
    cleanRecoveryContractValue(
      universe?.hash
    ).toLowerCase();

  const valid =
    cleanRecoveryContractValue(
      universe?.schema
    ) ===
      "ai-matchlab.value-fixture-universe.v1" &&
    cleanRecoveryContractValue(
      universe?.source
    ) ===
      "canonical_fixtures" &&
    Number.isInteger(count) &&
    count >= 0 &&
    canonicalIds.length === count &&
    canonicalIds.every(Boolean) &&
    new Set(canonicalIds).size ===
      canonicalIds.length &&
    /^[a-f0-9]{64}$/i.test(hash);

  if (!valid) {
    return null;
  }

  return {
    schema:
      "ai-matchlab.value-fixture-universe.v1",

    source:
      "canonical_fixtures",

    count,

    hash,

    canonicalIds:
      [...canonicalIds]
  };
}

function sameRecoveryFixtureUniverse(
  left,
  right
) {
  if (!left || !right) {
    return false;
  }

  if (
    left.count !== right.count ||
    left.hash !== right.hash ||
    left.canonicalIds.length !==
      right.canonicalIds.length
  ) {
    return false;
  }

  return left.canonicalIds.every(
    (id, index) =>
      id === right.canonicalIds[index]
  );
}

function frozenRecoverySiblingUniverse(
  payload,
  dayKey
) {
  if (
    !payload ||
    typeof payload !== "object" ||
    payload?.ok !== true ||
    cleanRecoveryContractValue(
      payload?.date
    ) !==
      cleanRecoveryContractValue(dayKey) ||
    cleanRecoveryContractValue(
      payload?.source
    ) !==
      HISTORICAL_RECOVERY_SENTINEL_SOURCE ||
    Number(payload?.count) !== 0 ||
    !Array.isArray(payload?.picks) ||
    payload.picks.length !== 0 ||
    payload
      ?.sourceContract
      ?.recoveryObservation !== true ||
    payload
      ?.sourceContract
      ?.retrospectiveModelOutputUsed !==
      false ||
    payload
      ?.recoveryContract
      ?.authenticPayloadRecovered !==
      false ||
    payload
      ?.recoveryContract
      ?.retrospectivePredictionGeneration !==
      false ||
    payload
      ?.recoveryContract
      ?.inventedHistoricalPicks !== false
  ) {
    return null;
  }

  return normalizedRecoveryFixtureUniverse(
    payload
      ?.sourceContract
      ?.fixtureUniverse
  );
}

export function buildHistoricalRecoveryPublicationBindingArtifact({
  dayKey = "",
  valueArtifact = null,
  planA2Artifact = null,
  planBArtifact = null,
  planB2Artifact = null,
  currentUniverse = null
} = {}) {
  const unchanged = () => ({
    valueArtifact,
    evidence: null
  });

  if (
    cleanRecoveryContractValue(
      valueArtifact?.source
    ) !==
      HISTORICAL_RECOVERY_SENTINEL_SOURCE
  ) {
    return unchanged();
  }

  const embeddedPrimary =
    normalizedRecoveryFixtureUniverse(
      valueArtifact?.fixtureUniverse
    );

  const embeddedSource =
    normalizedRecoveryFixtureUniverse(
      valueArtifact
        ?.sourceContract
        ?.fixtureUniverse
    );

  // 06/09 already carries its own frozen 477-fixture
  // universe. Preserve that exact historical cohort even
  // if current canonical later grows.
  if (
    embeddedPrimary &&
    embeddedSource &&
    sameRecoveryFixtureUniverse(
      embeddedPrimary,
      embeddedSource
    )
  ) {
    return {
      valueArtifact,
      evidence: {
        source:
          "artifact_embedded",

        count:
          embeddedPrimary.count,

        hash:
          embeddedPrimary.hash,

        plans:
          []
      }
    };
  }

  const a2Universe =
    frozenRecoverySiblingUniverse(
      planA2Artifact,
      dayKey
    );

  const bUniverse =
    frozenRecoverySiblingUniverse(
      planBArtifact,
      dayKey
    );

  const b2Universe =
    frozenRecoverySiblingUniverse(
      planB2Artifact,
      dayKey
    );

  const canonicalUniverse =
    normalizedRecoveryFixtureUniverse(
      currentUniverse
    );

  const consensus =
    Boolean(
      a2Universe &&
      bUniverse &&
      b2Universe &&
      canonicalUniverse &&
      sameRecoveryFixtureUniverse(
        a2Universe,
        bUniverse
      ) &&
      sameRecoveryFixtureUniverse(
        a2Universe,
        b2Universe
      ) &&
      sameRecoveryFixtureUniverse(
        a2Universe,
        canonicalUniverse
      )
    );

  if (!consensus) {
    return unchanged();
  }

  /*
   * IMPORTANT:
   * This is an in-memory publication binding artifact only.
   *
   * It does NOT modify:
   *   data/value-plans/<day>/plan-a.json
   *   A2/B/B2 recovery observations
   *   canonical truth
   *
   * The missing Plan A universe for 01-05 is supplied only
   * from exact A2/B/B2 frozen consensus that also matches
   * the current canonical Value universe.
   */
  const fixtureUniverse = {
    ...a2Universe,
    canonicalIds:
      [...a2Universe.canonicalIds]
  };

  const sourceContractUniverse = {
    ...fixtureUniverse,
    canonicalIds:
      [...fixtureUniverse.canonicalIds]
  };

  const bindingArtifact = {
    ...valueArtifact,

    fixtureUniverse,

    sourceContract: {
      ...(valueArtifact?.sourceContract || {}),

      fixtureUniverse:
        sourceContractUniverse
    }
  };

  return {
    valueArtifact:
      bindingArtifact,

    evidence: {
      source:
        "frozen_sibling_consensus",

      count:
        fixtureUniverse.count,

      hash:
        fixtureUniverse.hash,

      plans:
        ["A2", "B", "B2"]
    }
  };
}

export function recoveryPublicationBindingForDay(
  dayKey,
  valueArtifact
) {
  const planDir =
    resolveDataPath(
      "value-plans",
      dayKey
    );

  const planA2Artifact =
    readJsonSafe(
      path.join(
        planDir,
        "plan-a2.json"
      ),
      null
    );

  const planBArtifact =
    readJsonSafe(
      path.join(
        planDir,
        "plan-b.json"
      ),
      null
    );

  const planB2Artifact =
    readJsonSafe(
      path.join(
        planDir,
        "plan-b2.json"
      ),
      null
    );

  const currentUniverse =
    valueFixtureUniverseContract(
      buildValueFixtureUniverse(
        dayKey
      )
    );

  return buildHistoricalRecoveryPublicationBindingArtifact({
    dayKey,
    valueArtifact,
    planA2Artifact,
    planBArtifact,
    planB2Artifact,
    currentUniverse
  });
}

function valueForDay(dayKey, options = {}) {
  const file =
    resolveDataPath(
      "value",
      `${dayKey}.json`
    );

  const payload =
    readJsonSafe(
      file,
      null
    );

  const publication =
    resolvePlanAPublicationPayload(
      dayKey,
      payload
    );

  const publicationPayload =
    publication?.payload ||
    payload;

  const snapshotValueFile =
    options?.snapshotRoot
      ? path.join(
          options.snapshotRoot,
          "value.json"
        )
      : null;

  const snapshotPayload =
    options?.preserveValue === true &&
    snapshotValueFile
      ? readJsonSafe(
          snapshotValueFile,
          null
        )
      : null;

  const selectedPayload =
    selectValueArtifactForSnapshot({
      currentPayload:
        publicationPayload,
      snapshotPayload,
      preserveValue:
        options?.preserveValue === true
    });

  if (
    !selectedPayload ||
    typeof selectedPayload !== "object"
  ) {
    return {
      ok: true,
      date: dayKey,
      count: 0,
      picks: [],
      source:
        "missing_local_value_file"
    };
  }

  const preservedSnapshot =
    options?.preserveValue === true &&
    snapshotPayload === selectedPayload;

  return {
    ...selectedPayload,
    publicationAuthority:
      preservedSnapshot
        ? "preserved_snapshot_value"
        : publication?.authority ||
          "current_value_artifact"
  };
}

function detailFilesForDay(dayKey) {
  const dir = resolveDataPath("details", dayKey);

  if (!fs.existsSync(dir)) return [];

  return fs.readdirSync(dir)
    .filter(name => name.endsWith(".json"))
    .sort()
    .map(name => path.join(dir, name));
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function extractPlayerUsageSides(detail) {
  const direct = detail?.playerUsageIntel;
  const facts = detail?.researchedFacts?.playerUsageIntel;

  return {
    home: direct?.home || facts?.home || null,
    away: direct?.away || facts?.away || null
  };
}

function extractTeamNews(detail) {
  return (
    detail?.teamNewsIntel ||
    detail?.researchedFacts?.teamNewsIntel ||
    detail?.teamNews ||
    detail?.researchedFacts?.teamNews ||
    detail?.context?.teamNews ||
    detail?.aiTasks?.team_news ||
    null
  );
}

function numericConfidence(...values) {
  for (const value of values) {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }

  return 0;
}

function statusText(...values) {
  for (const value of values) {
    const s = String(value || "").trim().toLowerCase();
    if (s) return s;
  }

  return "";
}

function countTeamNewsContent(node) {
  if (!node || typeof node !== "object") return 0;

  return (
    asArray(node.absences).length +
    asArray(node.injuries).length +
    asArray(node.suspensions).length +
    asArray(node.notes).length +
    asArray(node.evidence).length +
    asArray(node.sources).length +
    asArray(node.items).length +
    asArray(node.players).length
  );
}

function isUsableTeamNews(teamNews) {
  if (!teamNews || typeof teamNews !== "object") return false;

  const status = statusText(
    teamNews.status,
    teamNews.state,
    teamNews.data?.status,
    teamNews.data?.state
  );

  if (
    status === "empty" ||
    status === "missing" ||
    status === "unavailable" ||
    status === "placeholder" ||
    status === "stub" ||
    status === "no_data" ||
    status === "none"
  ) {
    return false;
  }

  const confidence = numericConfidence(
    teamNews.confidence,
    teamNews.data?.confidence,
    teamNews.home?.confidence,
    teamNews.away?.confidence,
    teamNews.data?.home?.confidence,
    teamNews.data?.away?.confidence
  );

  const contentNodes = [
    teamNews,
    teamNews.data,
    teamNews.home,
    teamNews.away,
    teamNews.data?.home,
    teamNews.data?.away,
    teamNews.teamNews,
    teamNews.data?.teamNews
  ];

  const contentCount = contentNodes.reduce((sum, node) => sum + countTeamNewsContent(node), 0);

  if (contentCount > 0) return true;

  return (
    confidence > 0 &&
    (
      status === "ready" ||
      status === "ok" ||
      status === "available" ||
      status === "complete" ||
      status === "structured" ||
      status === "validated"
    )
  );
}

function isUsablePlayerUsageSide(side) {
  if (!side || typeof side !== "object") return false;

  const status = String(side?.status || side?.readyStatus || side?.meta?.status || "").toLowerCase();

  if (
    status === "unavailable" ||
    status === "missing" ||
    status === "placeholder" ||
    status === "stub"
  ) {
    return false;
  }

  const confidence =
    Number.isFinite(Number(side?.confidence)) ? Number(side.confidence) :
    Number.isFinite(Number(side?.meta?.confidence)) ? Number(side.meta.confidence) :
    0;

  const sampleMatches =
    Number.isFinite(Number(side?.sampleMatches)) ? Number(side.sampleMatches) :
    Number.isFinite(Number(side?.sampleCount)) ? Number(side.sampleCount) :
    Number.isFinite(Number(side?.matchCount)) ? Number(side.matchCount) :
    Number.isFinite(Number(side?.meta?.sampleMatches)) ? Number(side.meta.sampleMatches) :
    Number.isFinite(Number(side?.meta?.sampleCount)) ? Number(side.meta.sampleCount) :
    0;

  const expectedStarters =
    asArray(side?.expectedStarters).length > 0 ? asArray(side.expectedStarters) :
    asArray(side?.coreStarters).length > 0 ? asArray(side.coreStarters) :
    asArray(side?.starters).length > 0 ? asArray(side.starters) :
    asArray(side?.players).filter(player =>
      player?.role === "starter" ||
      player?.expectedStarter === true ||
      player?.isStarter === true
    );

  return (
    confidence > 0 &&
    sampleMatches >= 1 &&
    expectedStarters.length >= 6
  );
}

function summarizeDetail(detail) {
  const canonicalId = detail?.basic?.canonicalId || null;
  const matchId = canonicalId || normalizeMatchId(detail?.matchId || detail?.basic?.matchId || detail?.fixture?.matchId);

  const hasTravel =
    Boolean(detail?.travelContext) ||
    Boolean(detail?.travel) ||
    Boolean(detail?.context?.travel) ||
    Boolean(detail?.researchedFacts?.travelContext) ||
    Boolean(detail?.aiTasks?.travel_context);

  const playerUsageSides = extractPlayerUsageSides(detail);
  const playerUsageUsableSides = [
    isUsablePlayerUsageSide(playerUsageSides.home),
    isUsablePlayerUsageSide(playerUsageSides.away)
  ].filter(Boolean).length;

  const hasPlayerUsage = playerUsageUsableSides > 0;

  const teamNews = extractTeamNews(detail);
  const hasTeamNews = isUsableTeamNews(teamNews);

  const valueRows = [
    ...(Array.isArray(detail?.value) ? detail.value : []),
    ...(Array.isArray(detail?.valuePicks) ? detail.valuePicks : []),
    ...(Array.isArray(detail?.valueSummary?.picks) ? detail.valueSummary.picks : [])
  ];

  // hasValue = true only when there are actual picks with real signal.
  // Presence of valueSummary/meta alone is NOT sufficient — those can exist
  // even when count=0, causing false-positive detailsWithValue in the manifest.
  const hasValue =
    valueRows.length > 0 ||
    (Array.isArray(detail?.value) && detail.value.length > 0) ||
    (Array.isArray(detail?.valuePicks) && detail.valuePicks.length > 0) ||
    (Number.isFinite(detail?.valueSummary?.count) && detail.valueSummary.count > 0);

  const valueHasMatchProfile = valueRows.some(row =>
    row?.matchProfileApplied === true ||
    row?.matchProfileApplied === "true" ||
    (Array.isArray(row?.signals) && row.signals.includes("match_profile_applied"))
  );

  const serializedValue = JSON.stringify({
    value: detail?.value,
    valuePicks: detail?.valuePicks,
    valueSummary: detail?.valueSummary,
    analysis: detail?.analysis
  });

  const matchProfileApplied =
    Boolean(detail?.meta?.matchProfileApplied) ||
    valueHasMatchProfile ||
    serializedValue.includes("match_profile_applied");

  const valueSynced =
    Boolean(detail?.meta?.valueSynced) ||
    hasValue;

  return {
    canonicalId,
    matchId,
    hasTravel,
    hasPlayerUsage,
    playerUsageUsableSides,
    hasTeamNews,
    hasValue,
    matchProfileApplied,
    valueSynced,
    keys: Object.keys(detail || {}).sort()
  };
}

function emptyDir(dir) {
  if (!fs.existsSync(dir)) return;

  for (const entry of fs.readdirSync(dir)) {
    fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
  }
}

function detailIdCandidates(detail, fileBaseName) {
  return [
    detail?.basic?.canonicalId,
    detail?.matchId,
    detail?.basic?.matchId,
    detail?.basic?.providerMatchId,
    detail?.providerMatchId,
    detail?.fixture?.matchId,
    fileBaseName
  ]
    .map(x => String(x || "").trim())
    .filter(Boolean);
}

function copyDetails(dayKey, snapshotDetailsDir, options = {}) {
  const files = detailFilesForDay(dayKey);
  const summaries = [];
  let totalBytes = 0;
  let largest = { file: null, bytes: 0, mb: 0 };

  const preserveExistingDetails =
    options?.preserveDetails === true;

  const fixturesById =
    options?.fixturesById instanceof Map
      ? options.fixturesById
      : new Map();

  // Snapshot details contract: a detail may only ship when it belongs to the
  // day's final fixture set. Orphans (built for fixtures that later dropped out
  // of canonical) inflate the details count and mislead readiness metrics.
  // Pruning is only armed when the fixture set is non-empty — on a broken day
  // with zero fixtures we keep everything rather than wipe the cache.
  const validIds = options?.validIds instanceof Set && options.validIds.size > 0
    ? options.validIds
    : null;

  // Strict one-detail-per-fixture allow-list: the ONLY names a detail may ship
  // under are published fixture canonicalIds. A detail keyed by a stale wrong-day
  // twin cid (…20260708 beside the repaired …20260707) or by a dropped
  // cross-source duplicate's cid is not in this set and is pruned — even though
  // the looser validIds/candidate check would keep it (the fixture still carries
  // the stale id as matchId/matchKey/providerMatchId). When present, this set is
  // authoritative and supersedes the candidate check.
  const canonicalNames = options?.canonicalNames instanceof Set && options.canonicalNames.size > 0
    ? options.canonicalNames
    : null;
  const orphansRemoved = [];

  const isOrphan = (detail, fileBaseName, outName) => {
    if (canonicalNames) return !canonicalNames.has(String(outName || fileBaseName));
    if (!validIds) return false;
    return !detailIdCandidates(detail, fileBaseName).some(id => validIds.has(id));
  };

  ensureDir(snapshotDetailsDir);
  if (!preserveExistingDetails) {
    emptyDir(snapshotDetailsDir);
  }

  for (const src of files) {
    const detail = readJsonSafe(src, null);
    if (!detail || typeof detail !== "object") continue;

    // Prefer canonicalId for the filename — stable across provider changes.
    // Falls back to matchId for legacy detail files that predate canonical IDs.
    const matchId =
      detail?.basic?.canonicalId ||
      normalizeMatchId(detail?.matchId || detail?.basic?.matchId || detail?.fixture?.matchId) ||
      path.basename(src, ".json");

    if (isOrphan(detail, path.basename(src, ".json"), matchId)) {
      orphansRemoved.push(`${matchId}.json`);
      continue;
    }

    const outFile = path.join(snapshotDetailsDir, `${matchId}.json`);

    /*
      Ξ£ΞΊΟΟ€ΞΉΞΌΞ± Ξ”Ξ•Ξ ΞΊΟΞ²ΞΏΟ…ΞΌΞµ UI sections.
      Ξ¤ΞΏ deploy snapshot ΞΊΟΞ±Ο„Ξ¬ Ο€Ξ»Ξ®ΟΞµΟ‚ detail payload Ξ³ΞΉΞ± Ξ½Ξ± Ξ±Ξ½ΞΏΞ―Ξ³ΞµΞΉ Ο„ΞΏ Details panel ΟƒΟ„ΞΏ Render ΟΟ€Ο‰Ο‚ Ο„ΞΏ local.
    */
    const existingDeployDetail =
      preserveExistingDetails
        ? readJsonSafe(outFile, null)
        : null;

    const selectedExistingDetail =
      preserveExistingDetails &&
      existingDeployDetail &&
      typeof existingDeployDetail === "object"
        ? existingDeployDetail
        : null;

    const detailToWrite =
      selectedExistingDetail ||
      detail;

    const fixtureRow =
      fixturesById.get(
        String(matchId || "").trim()
      ) ||
      fixturesById.get(
        String(
          detailToWrite?.basic?.canonicalId ||
          detailToWrite?.matchId ||
          detailToWrite?.basic?.matchId ||
          detailToWrite?.fixture?.matchId ||
          ""
        ).trim()
      ) ||
      null;

    let detailStateSync = null;

    if (
      fixtureRow &&
      detailToWrite &&
      typeof detailToWrite === "object"
    ) {
      detailStateSync =
        synchronizeDetailStatusState(
          detailToWrite,
          fixtureRow
        );

      if (!detailStateSync.ok) {
        throw new Error(
          `detail_status_sync_failed:${matchId}:${detailStateSync.reason || "unknown"}`
        );
      }
    }

    const mustWriteDetail =
      !selectedExistingDetail ||
      detailStateSync?.changed === true;

    if (mustWriteDetail) {
      writeJsonStable(
        outFile,
        detailToWrite
      );
    }

    const bytes = canonicalDetailBytesOfFile(outFile);
    totalBytes += bytes;

    if (bytes > largest.bytes) {
      largest = {
        file: path.basename(outFile),
        bytes,
        mb: mb(bytes)
      };
    }

    summaries.push({
      file: path.basename(outFile),
      bytes,
      sha256: canonicalFileSha256(outFile),
      mb: mb(bytes),
      ...summarizeDetail(detailToWrite)
    });
  }

  if (options?.preserveDetails === true && fs.existsSync(snapshotDetailsDir)) {
    summaries.length = 0;
    totalBytes = 0;
    largest = { file: null, bytes: 0, mb: 0 };

    for (const name of fs.readdirSync(snapshotDetailsDir).filter(x => x.endsWith(".json")).sort()) {
      const detailFile = path.join(snapshotDetailsDir, name);
      const detail = readJsonSafe(detailFile, null);
      if (!detail || typeof detail !== "object") continue;

      // preserveDetails keeps expensive detail payloads across exports, but an
      // orphan is not a cache hit — it is a fixture that no longer exists in
      // the day's final set. Delete it so counts stay honest.
      const detailId =
        path.basename(
          name,
          ".json"
        );

      if (
        isOrphan(
          detail,
          detailId,
          detailId
        )
      ) {
        fs.rmSync(
          detailFile,
          {
            force: true
          }
        );

        orphansRemoved.push(name);
        continue;
      }

      const fixtureRow =
        fixturesById.get(detailId) ||
        fixturesById.get(
          String(
            detail?.basic?.canonicalId ||
            detail?.matchId ||
            detail?.basic?.matchId ||
            detail?.fixture?.matchId ||
            ""
          ).trim()
        ) ||
        null;

      if (fixtureRow) {
        const detailStateSync =
          synchronizeDetailStatusState(
            detail,
            fixtureRow
          );

        if (!detailStateSync.ok) {
          throw new Error(
            `preserved_detail_status_sync_failed:${detailId}:${detailStateSync.reason || "unknown"}`
          );
        }

        if (detailStateSync.changed) {
          writeJsonStable(
            detailFile,
            detail
          );
        }
      }

      const bytes =
        canonicalDetailBytesOfFile(
          detailFile
        );
      totalBytes += bytes;

      if (bytes > largest.bytes) {
        largest = {
          file: name,
          bytes,
          mb: mb(bytes)
        };
      }

      summaries.push({
        file: name,
        bytes,
        sha256: canonicalFileSha256(detailFile),
        mb: mb(bytes),
        ...summarizeDetail(detail)
      });
    }
  }
  return {
    count: summaries.length,
    totalBytes,
    totalMb: mb(totalBytes),
    largest,
    orphansRemoved,
    summaries
  };
}

function fixturePublicationId(fixture) {
  return String(
    fixture?.canonicalId ||
    fixture?.matchId ||
    ""
  ).trim();
}

function normalizeFixtureIdAllowlist(values) {
  if (values instanceof Set) {
    return new Set(
      [...values]
        .map(value => String(value || "").trim())
        .filter(Boolean)
    );
  }

  if (Array.isArray(values)) {
    return new Set(
      values
        .map(value => String(value || "").trim())
        .filter(Boolean)
    );
  }

  return null;
}

// Recovery is deliberately narrower than a normal day export: no fixture,
 // Value, shadow, or non-target Detail writes are permitted.
export function refreshBoundedRecoveryManifest(dayKey, detailIds) {
  const root = resolveDataPath("deploy-snapshots", dayKey);
  const manifestFile = path.join(root, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  if (!validateDeploySnapshotManifest(manifest, dayKey).ok || manifest.version !== "deploy-snapshot-v2")
    throw new Error("recovery_manifest_invalid");
  const targets = new Set(detailIds);
  if (!targets.size || targets.size !== detailIds.length || detailIds.some(id => !/^cid_[A-Za-z0-9_]+$/.test(id)))
    throw new Error("recovery_manifest_targets_invalid");
  const fixtures = JSON.parse(fs.readFileSync(path.join(root,"fixtures.json"),"utf8")).fixtures;
  const universe = new Set(fixtures.map(row => row.canonicalId || row.matchId));
  const names = new Set(manifest.details.map(row => row.file));
  const disk = fs.readdirSync(path.join(root,"details")).sort();
  if (universe.size !== fixtures.length || names.size !== universe.size ||
      disk.length !== names.size || disk.some(name => !names.has(name)) ||
      [...universe].some(id => !names.has(id+".json")) || [...targets].some(id => !universe.has(id)))
    throw new Error("recovery_manifest_universe_mismatch");
  for (const [name, hash] of Object.entries(manifest.fileHashes))
    if (canonicalFileSha256(path.join(root,name)) !== hash) throw new Error("recovery_immutable_file_drift:"+name);
  let total = 0;
  let largest = {file:null,bytes:0,mb:0};
  manifest.details = manifest.details.map(row => {
    const file = path.join(root,"details",row.file);
    const bytes = canonicalDetailBytesOfFile(file);
    const sha256 = canonicalFileSha256(file);
    const id = row.file.slice(0,-5);
    let next = row;
    if (targets.has(id)) {
      const summary = summarizeDetail(JSON.parse(fs.readFileSync(file,"utf8")));
      if (summary.canonicalId !== id) throw new Error("recovery_detail_identity_mismatch:"+id);
      next = {...row,bytes,sha256,mb:mb(bytes),...summary};
    } else if (row.bytes !== bytes || row.sha256 !== sha256) {
      throw new Error("recovery_non_target_detail_drift:"+id);
    }
    total += bytes;
    if (bytes > largest.bytes) largest = {file:row.file,bytes,mb:mb(bytes)};
    return next;
  });
  const rows = manifest.details;
  manifest.coverage = {...manifest.coverage,
    detailsWithTravel:rows.filter(x=>x.hasTravel).length,
    detailsWithPlayerUsage:rows.filter(x=>x.hasPlayerUsage).length,
    playerUsageUsableSides:rows.reduce((sum,x)=>sum+Number(x.playerUsageUsableSides||0),0),
    playerUsageTotalSides:rows.length*2,
    detailsWithTeamNews:rows.filter(x=>x.hasTeamNews).length,
    detailsWithValue:rows.filter(x=>x.hasValue).length,
    matchProfileApplied:rows.filter(x=>x.matchProfileApplied).length};
  manifest.sizes = {...manifest.sizes,detailsTotalMb:mb(total),largestDetail:largest};
  manifest.generatedAt = new Date().toISOString();
  manifest.hash = computeDeploySnapshotManifestHash(manifest);
  if (!validateDeploySnapshotManifest(manifest,dayKey).ok) throw new Error("recovery_manifest_output_invalid");
  writeJsonStable(manifestFile,manifest);
  return {ok:true,hash:manifest.hash};
}

export async function exportDeploySnapshotDay(dayKey, options = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dayKey || ""))) {
    throw new Error(`invalid dayKey: ${dayKey}`);
  }

  const startedAt = new Date().toISOString();

  const snapshotRoot = resolveDataPath("deploy-snapshots", dayKey);
  const snapshotDetailsDir = path.join(snapshotRoot, "details");

  ensureDir(snapshotRoot);
  ensureDir(snapshotDetailsDir);

  const fixturesSnapshot = fixturesForSnapshotDay(dayKey);
  const allFixtures = enrichFixtureRowsFromDisplaySnapshot(
    dayKey,
    fixturesSnapshot.fixtures
  );

  const publicationMode =
    options?.publicationMode === "intraday_status_only"
      ? "intraday_status_only"
      : "full_current_universe";

  const fixtureIdAllowlist =
    publicationMode === "intraday_status_only"
      ? normalizeFixtureIdAllowlist(
          options?.fixtureIdAllowlist
        )
      : null;

  const authoritativelyRemovedFixtureIds =
    [
      ...(
        normalizeFixtureIdAllowlist(
          options
            ?.authoritativelyRemovedFixtureIds
        ) ||
        new Set()
      )
    ].sort();

  const legacyPrunedFixtureIds =
    [
      ...(
        normalizeFixtureIdAllowlist(
          options
            ?.legacyPrunedFixtureIds
        ) ||
        new Set()
      )
    ].sort();

  if (
    publicationMode === "intraday_status_only" &&
    allFixtures.length > 0 &&
    (!fixtureIdAllowlist || fixtureIdAllowlist.size === 0)
  ) {
    throw new Error(
      `intraday_status_only_fixture_allowlist_missing:${dayKey}`
    );
  }

  const fixtures =
    fixtureIdAllowlist
      ? allFixtures.filter(fixture =>
          fixtureIdAllowlist.has(
            fixturePublicationId(fixture)
          )
        )
      : allFixtures;

  const realizedFixtureIds =
    new Set(
      fixtures
        .map(fixturePublicationId)
        .filter(Boolean)
    );

  const allowlistMissingFromCurrent =
    fixtureIdAllowlist
      ? [...fixtureIdAllowlist]
          .filter(id => !realizedFixtureIds.has(id))
          .sort()
      : [];

  if (allowlistMissingFromCurrent.length > 0) {
    throw new Error(
      `intraday_status_only_allowlist_missing_current_fixture:${dayKey}:${allowlistMissingFromCurrent.join(",")}`
    );
  }

  const deferredFixtureIds =
    fixtureIdAllowlist
      ? allFixtures
          .map(fixturePublicationId)
          .filter(id => id && !fixtureIdAllowlist.has(id))
          .sort()
      : [];

  const fixturesSource = fixturesSnapshot.source;
  const targetFixtureGate = resolveManifestTargetFixtureGate(fixturesSnapshot);

  // Default to preserving existing deploy snapshot details.
  // Details are expensive/cache-like UI artifacts; a plain export must not erase
  // them just because the canonical details source is empty or incomplete.
  // Callers that intentionally want a clean details export may pass
  // { preserveDetails: false } explicitly.
  const preserveDetails = options?.preserveDetails !== false;

  const value = valueForDay(dayKey, { snapshotRoot, preserveValue: options?.preserveValue === true });

  // Every identifier a detail might be keyed under for the day's fixtures.
  const validIds = new Set();
  for (const fixture of fixtures) {
    for (const id of [
      fixture?.canonicalId,
      fixture?.matchId,
      fixture?.sourceMatchId,
      fixture?.sourceId,
      fixture?.matchKey
    ]) {
      const key = String(id || "").trim();
      if (key) validIds.add(key);
    }
  }

  // Strict output allow-list: exactly one detail file per fixture, named after
  // the fixture's canonicalId (matchId fallback ONLY for a fixture that genuinely
  // has no canonicalId). Deliberately excludes matchId/matchKey when a canonicalId
  // exists — those can still carry a stale wrong-day twin (…20260708) that would
  // otherwise keep a duplicate detail alive.
  const canonicalNames = new Set();

  for (const fixture of fixtures) {
    const cid =
      String(
        fixture?.canonicalId || ""
      ).trim();

    const name =
      cid ||
      String(
        fixture?.matchId || ""
      ).trim();

    if (name) {
      canonicalNames.add(name);
    }
  }

  const fixturesById =
    new Map();

  for (const fixture of fixtures) {
    const fixtureIds = [
      fixture?.canonicalId,
      fixture?.matchId,
      fixture?.providerMatchId,
      fixture?.sourceMatchId,
      fixture?.matchKey
    ]
      .map(value =>
        String(value || "").trim()
      )
      .filter(Boolean);

    for (const fixtureId of fixtureIds) {
      fixturesById.set(
        fixtureId,
        fixture
      );
    }
  }

  let detailsReport = copyDetails(
    dayKey,
    snapshotDetailsDir,
    {
      preserveDetails,
      validIds,
      canonicalNames,
      fixturesById
    }
  );

  // Fixtures that ended the day without any detail file. Ground-truth check
  // against the snapshot details directory on disk (not the summaries list,
  // which can skew across the preserveDetails rebuild) — a detail is present
  // if <id>.json exists for the fixture's canonicalId or matchId.
  const detailIdsOnDisk = () => new Set(
    fs.existsSync(snapshotDetailsDir)
      ? fs.readdirSync(snapshotDetailsDir)
          .filter(name => name.endsWith(".json"))
          .map(name => name.slice(0, -".json".length))
      : []
  );
  const missingRowsAgainst = idSet => fixtures.filter(fixture => {
    const cid = String(fixture?.canonicalId || "").trim();
    const mid = String(fixture?.matchId || "").trim();
    return !(cid && idSet.has(cid)) && !(mid && idSet.has(mid));
  });

  let missingRows = missingRowsAgainst(detailIdsOnDisk());

  // Status-only publication is not a detail-building path. The caller has
  // already locked this export to the previously published detail-complete
  // universe. If that invariant is broken, fail closed instead of silently
  // invoking the full detail foundation pipeline.
  if (
    missingRows.length &&
    publicationMode === "intraday_status_only"
  ) {
    throw new Error(
      `intraday_status_only_missing_published_details:${dayKey}:` +
      missingRows
        .map(fixture => fixturePublicationId(fixture))
        .filter(Boolean)
        .sort()
        .join(",")
    );
  }

  // Missing-detail GUARANTEE. Every publishable fixture must ship a detail page
  // (even a sparse one — buildDetails never skips, it writes empty blocks). If
  // any fixture lacks a detail on disk, build it NOW from the same published
  // universe and re-copy, so a snapshot can never go out with a fixture that has
  // no detail. This is the publish choke point: whatever any upstream builder
  // did, completeness is enforced here. Anything still missing afterwards is a
  // genuine build failure and stays reported for the invariant gate.
  if (missingRows.length && options?.buildMissingDetails !== false) {
    console.warn("[export-deploy-snapshot] backfilling missing details", {
      dayKey,
      count: missingRows.length,
      fixtures: missingRows.map(f => String(f?.canonicalId || f?.matchId || ""))
    });

    await ensureDetailsForFixtures(dayKey, missingRows, { allRows: fixtures });

    // Bring the freshly built details into the snapshot, then re-check on disk.
    detailsReport = copyDetails(
      dayKey,
      snapshotDetailsDir,
      {
        preserveDetails,
        validIds,
        canonicalNames,
        fixturesById
      }
    );
    missingRows = missingRowsAgainst(detailIdsOnDisk());

    if (missingRows.length) {
      console.error("[export-deploy-snapshot] details still missing after backfill", {
        dayKey,
        count: missingRows.length,
        fixtures: missingRows.map(f => String(f?.canonicalId || f?.matchId || ""))
      });
    }
  }

  if (
    missingRows.length &&
    options?.failOnMissingDetails === true
  ) {
    throw new Error(
      `snapshot_missing_details_fail_closed:${dayKey}:` +
      missingRows
        .map(fixture => fixturePublicationId(fixture))
        .filter(Boolean)
        .sort()
        .join(",")
    );
  }

  const detailsMissingForFixtures = missingRows
    .map(fixture => String(fixture?.canonicalId || fixture?.matchId || ""));

  const fixturesByLeague = {};
  for (const fixture of fixtures) {
    const slug = String(fixture?.leagueSlug || "unknown");
    fixturesByLeague[slug] = (fixturesByLeague[slug] || 0) + 1;
  }

  // Public-id alignment. The display universe, odds.json and every detail file
  // are keyed by canonicalId, but ESPN/reconciled fixture rows still carry the
  // numeric provider id as `matchId` (only flashscore-sourced rows already
  // expose the cid). Left as-is the UI reads that provider id from fixtures.json
  // and asks /details and /api/multi-odds with it, missing the canonical-keyed
  // artifacts — the "details not built yet" gap that hit ~92% of a cup/South-
  // American day (2026-07-14). Expose canonicalId as the public matchId here (the
  // one artifact the display reads) while preserving the provider id under
  // providerMatchId/sourceMatchId for source-side joins. Idempotent: a row whose
  // matchId already equals its canonicalId is untouched.
  const alignedFixtures = fixtures.map(fx => {
    const cid = String(fx?.canonicalId || "").trim();
    if (!cid || String(fx?.matchId || "") === cid) return fx;
    return {
      ...fx,
      matchId: cid,
      providerMatchId: fx.providerMatchId || fx.matchId || fx.sourceMatchId || null
    };
  });

  const fixturesOut = {
    ok: true,
    date: dayKey,
    count: alignedFixtures.length,
    fixtures: alignedFixtures
  };

  const valueOut = {
    ...value,
    ok: value?.ok !== false,
    date: dayKey,
    count: Array.isArray(value?.picks) ? value.picks.length : Number(value?.count || 0),
    picks: Array.isArray(value?.picks) ? value.picks : []
  };

  writeJsonStable(path.join(snapshotRoot, "fixtures.json"), fixturesOut);

  const snapshotValueFile = path.join(
    snapshotRoot,
    "value.json"
  );

  const preserveSnapshotValueBytes =
    options?.preserveValue === true &&
    isValidValueArtifact(
      readJsonSafe(snapshotValueFile, null)
    );

  if (!preserveSnapshotValueBytes) {
    writeJsonStable(snapshotValueFile, valueOut);
  }

  // Manifest semantics must describe the artifact that is actually on disk.
  // This is especially important for intraday preserveValue: if the frozen
  // snapshot has 7 picks while the current daily artifact has shrunk to 5,
  // the preserved bytes and every published count/source/freshness field must
  // stay on the same 7-pick artifact. Any malformed or internally inconsistent
  // persisted Value file blocks export before manifest publication.
  const persistedValueOut =
    validatedPersistedSnapshotValueArtifact(
      readJsonSafe(snapshotValueFile, null),
      dayKey
    );

  // Ship the production value-audit (rejection ledger) next to value.json so a
  // published 0-pick day is explained, not mistaken for a broken pipeline
  // (report 2026-07-07 #5). Written by buildValueDay at data/value/_audit/<day>;
  // best-effort — a day built before this landed simply has no audit to ship.
  const snapshotValueAuditFile = path.join(
    snapshotRoot,
    "value-audit.json"
  );

  const preservedSnapshotValueAudit =
    options?.preserveValue === true
      ? readJsonSafe(snapshotValueAuditFile, null)
      : null;

  const valueAudit =
    preservedSnapshotValueAudit ||
    readJsonSafe(
      resolveDataPath(
        "value",
        "_audit",
        `${dayKey}.json`
      ),
      null
    );

  const valueAuditPresent = Boolean(
    valueAudit &&
    typeof valueAudit === "object"
  );

  assertArchivedValueRelease({day:dayKey,stageDir:snapshotRoot,
    receiptFile:resolveDataPath('history-resolutions',dayKey,'original-value-restoration.v1.json')});

  const preserveSnapshotValueAuditBytes =
    Boolean(preservedSnapshotValueAudit);

  if (
    valueAuditPresent &&
    !preserveSnapshotValueAuditBytes
  ) {
    writeJsonStable(
      snapshotValueAuditFile,
      valueAudit
    );
  }

  // Plan C is exported as an explicitly labelled shadow artifact. A missing
  // daily source is represented honestly as available:false; an existing but
  // invalid or modified source fails the entire export closed. It never
  // changes the official Value artifact or its publication authority.
  const snapshotPlanCShadowFile = path.join(snapshotRoot, "plan-c-shadow.json");
  const snapshotPlanCShadowAuditFile = path.join(snapshotRoot, "plan-c-shadow-audit.json");
  // Historical terminal-status convergence must retain the exact existing
  // shadow observation and audit, even when its source has since been pruned.
  const preserveShadow = options?.preserveShadow === true;
  const planCShadowLoaded = preserveShadow
    ? { payload: readJsonSafe(snapshotPlanCShadowFile, null) }
    : readPlanCShadowDay(dayKey);

  const planCShadowOut =
    planCShadowLoaded.payload;

  const planCShadowAudit = preserveShadow
    ? readJsonSafe(snapshotPlanCShadowAuditFile, null)
    : buildPlanCShadowExportAudit(
      dayKey,
      planCShadowLoaded,
      startedAt
    );

  if (preserveShadow && !validatePlanCShadowPreservedAudit(planCShadowAudit, planCShadowOut, dayKey).ok) {
    throw new Error("preserved_plan_c_shadow_invalid");
  }

  if (!preserveShadow) writeJsonStable(
    snapshotPlanCShadowFile,
    planCShadowOut
  );

  if (!preserveShadow) writeJsonStable(
    snapshotPlanCShadowAuditFile,
    planCShadowAudit
  );

  const latestCanonicalAt = latestCanonicalFixtureUpdatedAt(dayKey);
  const valueArtifactAt = maxArtifactTime(
    persistedValueOut?.updatedAt,
    persistedValueOut?.createdAt,
    persistedValueOut?.generatedAt,
    valueAudit?.generatedAt
  );
const valueFreshAgainstCanonical = (latestCanonicalAt === null || valueArtifactAt === null)
  ? null
  : valueArtifactAt >= latestCanonicalAt;

// Historical Plan A is immutable after freeze. Later canonical status/FT
// timestamps may advance, but a stale timestamp is waivable only when an
// explicitly preserved artifact is exact-identity bound to this day's
// canonical fixture universe with zero orphan or missing-id picks.
const recoveryPublicationBinding =
  recoveryPublicationBindingForDay(
    dayKey,
    persistedValueOut
  );

const frozenValueBinding = evaluateFrozenValueFixtureBinding({
  preserveSnapshotValueBytes,
  frozenPublicationAuthority:
    isFrozenPlanAPublication(
      recoveryPublicationBinding.valueArtifact
    ),
  dayKey,
  valueArtifact:
    recoveryPublicationBinding.valueArtifact,
  fixtures
});

const manifest = {
    ok: true,
    date: dayKey,
    generatedAt: new Date().toISOString(),
    startedAt,
    source: "local_canonical_export",
    version: "deploy-snapshot-v2",
    fixturesSource,
    sourceFixtureJsonCount: fixturesSnapshot.sourceFixtureJsonCount,
    fixtureJsonCount: fixturesSnapshot.fixtureJsonCount,
    canonicalFixtureCount: fixturesSnapshot.canonicalFixtureCount,
    snapshotRescuedCount: fixturesSnapshot.snapshotRescuedCount || 0,
    snapshotRescuedLeagues: fixturesSnapshot.snapshotRescuedLeagues || [],
    canonicalCoverageFixtureCount: targetFixtureGate.canonicalCoverageFixtureCount,
    staticMinTargetFixtures: targetFixtureGate.staticMinTargetFixtures,
    minTargetFixtures: targetFixtureGate.minTargetFixtures,
    minTargetFixtureSource: targetFixtureGate.minTargetFixtureSource,
    publicationUniverse: {
      mode: publicationMode,
      currentFixtureCount: allFixtures.length,
      publishedFixtureCount: fixtures.length,
      deferredFixtureCount: deferredFixtureIds.length,
      deferredFixtureIds,
      authoritativelyRemovedFixtureCount:
        authoritativelyRemovedFixtureIds.length,
      authoritativelyRemovedFixtureIds,
      legacyPrunedFixtureCount:
        legacyPrunedFixtureIds.length,
      legacyPrunedFixtureIds
    },
    files: {
      fixtures: "fixtures.json",
      value: "value.json",
      valueAudit: valueAuditPresent ? "value-audit.json" : null,
      planCShadow: "plan-c-shadow.json",
      planCShadowAudit: "plan-c-shadow-audit.json",
      detailsDir: "details"
    },
    fileHashes: {
      "fixtures.json": canonicalFileSha256(path.join(snapshotRoot, "fixtures.json")),
      "value.json": canonicalFileSha256(path.join(snapshotRoot, "value.json")),
      ...(valueAuditPresent
        ? { "value-audit.json": canonicalFileSha256(snapshotValueAuditFile) }
        : {}),
      "plan-c-shadow.json": canonicalFileSha256(snapshotPlanCShadowFile),
      "plan-c-shadow-audit.json": canonicalFileSha256(snapshotPlanCShadowAuditFile)
    },
    counts: {
      fixtures: fixturesOut.count,
      valuePicks: persistedValueOut.count,
      planCShadowPredictions: planCShadowOut.count,
      planCShadowPicks: planCShadowOut.pickCount,
      details: detailsReport.count,
      detailsMatchedToFixtures: detailsReport.count,
      orphanDetailsRemoved: detailsReport.orphansRemoved.length,
      detailsMissingForFixtures: detailsMissingForFixtures.length
    },
    // Value artifact gate: `missing_local_value_file` while fixtures exist is a
    // PIPELINE failure (the value build never produced data/value/<day>.json),
    // not a legitimate "no picks today" — the exact silent failure mode of the
    // 2026-07-02 outage. check-value-artifact-gate.js turns the workflow red on it.
valueGate: {
  fixtures: fixturesOut.count,
  valuePicks: persistedValueOut.count,
  valueSource: String(persistedValueOut?.source || "local_value_file"),
  latestCanonicalUpdatedAt: latestCanonicalAt === null ? null : new Date(latestCanonicalAt).toISOString(),
  valueArtifactAt: valueArtifactAt === null ? null : new Date(valueArtifactAt).toISOString(),
  valueFreshAgainstCanonical,
  mode: frozenValueBinding.mode,
  frozenIdentityBound: frozenValueBinding.frozenIdentityBound,
  frozenReleaseSafe: frozenValueBinding.releaseSafe,
  frozenPickCount: frozenValueBinding.frozenPickCount,
  orphanPickCount: frozenValueBinding.orphanPickCount,
  orphanPickIds: frozenValueBinding.orphanPickIds,
  missingMatchIdPickCount: frozenValueBinding.missingMatchIdPickCount,
  missingMatchIdPickIndexes: frozenValueBinding.missingMatchIdPickIndexes,
  dayBound: frozenValueBinding.dayBound,
  canonicalSourceBound: frozenValueBinding.canonicalSourceBound,
  recoveryContractBound: frozenValueBinding.recoveryContractBound === true,
  recoveryPublishedUniverseBound: frozenValueBinding.recoveryPublishedUniverseBound === true,
  recoveryUniverseEvidenceSource:
    recoveryPublicationBinding.evidence?.source || null,
  recoveryUniverseEvidenceCount:
    recoveryPublicationBinding.evidence?.count ?? null,
  recoveryUniverseEvidenceHash:
    recoveryPublicationBinding.evidence?.hash || null,
  recoveryUniverseEvidencePlans:
    Array.isArray(recoveryPublicationBinding.evidence?.plans)
      ? [...recoveryPublicationBinding.evidence.plans]
      : [],
  ok: !(fixturesOut.count > 0 && String(persistedValueOut?.source || "") === "missing_local_value_file") && (
    valueFreshAgainstCanonical !== false || frozenValueBinding.releaseSafe === true
  )
},
fixturesByLeague,
    orphanDetailsRemoved: detailsReport.orphansRemoved,
    detailsMissingForFixtures,
    coverage: {
      minTargetFixtures: targetFixtureGate.minTargetFixtures,
      minTargetFixtureSource: targetFixtureGate.minTargetFixtureSource,
      canonicalCoverageFixtureCount: targetFixtureGate.canonicalCoverageFixtureCount,
      detailsWithTravel: detailsReport.summaries.filter(x => x.hasTravel).length,
      detailsWithPlayerUsage: detailsReport.summaries.filter(x => x.hasPlayerUsage).length,
      playerUsageUsableSides: detailsReport.summaries.reduce((sum, x) => sum + Number(x.playerUsageUsableSides || 0), 0),
      playerUsageTotalSides: detailsReport.summaries.length * 2,
      detailsWithTeamNews: detailsReport.summaries.filter(x => x.hasTeamNews).length,
      detailsWithValue: detailsReport.summaries.filter(x => x.hasValue).length,
      matchProfileApplied: detailsReport.summaries.filter(x => x.matchProfileApplied).length
    },
    sizes: {
      fixturesMb: mb(bytesOfFile(path.join(snapshotRoot, "fixtures.json"))),
      valueMb: mb(bytesOfFile(path.join(snapshotRoot, "value.json"))),
      planCShadowMb: mb(bytesOfFile(snapshotPlanCShadowFile)),
      detailsTotalMb: detailsReport.totalMb,
      largestDetail: detailsReport.largest
    },
    details: detailsReport.summaries
  };

  manifest.hash = computeDeploySnapshotManifestHash(manifest);

  writeJsonStable(path.join(snapshotRoot, "manifest.json"), manifest);

  const latest = {
    ok: true,
    date: dayKey,
    generatedAt: manifest.generatedAt,
    manifest: `data/deploy-snapshots/${dayKey}/manifest.json`,
    fixtures: `data/deploy-snapshots/${dayKey}/fixtures.json`,
    value: `data/deploy-snapshots/${dayKey}/value.json`,
    planCShadow: `data/deploy-snapshots/${dayKey}/plan-c-shadow.json`,
    planCShadowAudit: `data/deploy-snapshots/${dayKey}/plan-c-shadow-audit.json`,
    detailsDir: `data/deploy-snapshots/${dayKey}/details`,
    hash: manifest.hash
  };

  const latestFile = resolveDataPath("deploy-snapshots", "latest.json");
  let updateLatest = options?.updateLatest !== false;

  // Rebuilding a past day (recovery dispatch) must not point the live engine
  // back in time; only an explicit updateLatest:true may move latest backwards.
  if (updateLatest && options?.updateLatest !== true) {
    const existingLatest = readJsonSafe(latestFile, null);
    if (existingLatest?.date && String(dayKey) < String(existingLatest.date)) {
      console.warn(
        `[deploy-snapshot] latest.json kept at ${existingLatest.date}; rebuilt older day ${dayKey}`
      );
      updateLatest = false;
    }
  }

  if (updateLatest) {
    writeJsonStable(latestFile, latest);
  }

  return {
    ok: true,
    date: dayKey,
    snapshotRoot,
    manifestFile: path.join(snapshotRoot, "manifest.json"),
    latestFile,
    latestUpdated: updateLatest,
    counts: manifest.counts,
    coverage: manifest.coverage,
    sizes: manifest.sizes,
    hash: manifest.hash
  };
}

export function parseDeploySnapshotCliArgs(
  argv = process.argv.slice(2)
) {
  const out = {
    dayKey: null,
    preserveDetails: true,
    preserveValue: false,
    updateLatest: undefined,
    buildMissingDetails: undefined,
    failOnMissingDetails: false,
    help: false
  };

  for (
    let index = 0;
    index < argv.length;
    index += 1
  ) {
    const arg =
      String(argv[index] || "").trim();

    if (!arg) continue;

    if (
      /^\d{4}-\d{2}-\d{2}$/u.test(arg) &&
      !out.dayKey
    ) {
      out.dayKey = arg;
      continue;
    }

    if (arg === "--no-update-latest") {
      out.updateLatest = false;
      continue;
    }

    if (arg === "--update-latest") {
      out.updateLatest = true;
      continue;
    }

    if (arg === "--replace-details") {
      out.preserveDetails = false;
      continue;
    }

    if (arg === "--preserve-details") {
      out.preserveDetails = true;
      continue;
    }

    if (arg === "--preserve-value") {
      out.preserveValue = true;
      continue;
    }

    if (
      arg ===
      "--no-build-missing-details"
    ) {
      out.buildMissingDetails = false;
      continue;
    }

    if (
      arg ===
      "--fail-on-missing-details"
    ) {
      out.failOnMissingDetails = true;
      continue;
    }

    if (
      arg === "--help" ||
      arg === "-h"
    ) {
      out.help = true;
      continue;
    }

    throw new Error(
      `Unknown argument: ${arg}`
    );
  }

  return out;
}

function deploySnapshotUsage() {
  return [
    "Usage:",
    "  node engine-v1/jobs/export-deploy-snapshot-day.js YYYY-MM-DD [options]",
    "",
    "Options:",
    "  --no-update-latest          Build snapshot without promoting latest.json",
    "  --update-latest             Explicitly promote latest.json",
    "  --replace-details           Replace snapshot details from data/details/<day>",
    "  --preserve-details          Preserve existing snapshot details (default)",
    "  --preserve-value            Preserve an existing valid snapshot Value artifact",
    "  --no-build-missing-details  Never backfill missing Details during export",
    "  --fail-on-missing-details   Fail if a published fixture has no Detail"
  ].join("\n");
}

if (
  process.argv[1] &&
  process.argv[1].endsWith(
    "export-deploy-snapshot-day.js"
  )
) {
  (async () => {
    try {
      const args =
        parseDeploySnapshotCliArgs();

      if (args.help) {
        console.log(
          deploySnapshotUsage()
        );
        return;
      }

      if (!args.dayKey) {
        throw new Error(
          "missing_day_key"
        );
      }

      const result =
        await exportDeploySnapshotDay(
          args.dayKey,
          {
            preserveDetails:
              args.preserveDetails,

            preserveValue:
              args.preserveValue,

            updateLatest:
              args.updateLatest,

            buildMissingDetails:
              args.buildMissingDetails,

            failOnMissingDetails:
              args.failOnMissingDetails
          }
        );

      console.log(
        JSON.stringify(
          result,
          null,
          2
        )
      );
    }
    catch (err) {
      console.error(
        "[export-deploy-snapshot-day] fatal",
        err
      );

      process.exit(1);
    }
  })();
}
