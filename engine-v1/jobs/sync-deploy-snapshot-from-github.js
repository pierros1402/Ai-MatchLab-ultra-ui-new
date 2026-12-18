/**
 * Strict runtime snapshot synchronizer.
 *
 * Contract:
 *   - Every sync is pinned to one immutable Git commit SHA.
 *   - The complete day directory is assembled in staging and validated before
 *     the served directory is replaced.
 *   - Stale/orphan files disappear because promotion replaces the whole day.
 *   - The HTTP engine runs this module in a CHILD PROCESS; filesystem/network
 *     work never blocks the web server event loop.
 *   - latest.json is promoted last and only when it is bound to the same day and
 *     manifest hash at the same immutable commit.
 */

import { randomUUID, createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  canonicalTextBuffer,
  canonicalBufferSha256,
  computeDeploySnapshotManifestHash,
  validateDeploySnapshotManifest
} from "../core/deploy-snapshot-release-contract.js";
import { resolveDataPath } from "../storage/data-root.js";
import { beginPublication, finishPublication, waitForPublicationReadersToDrain } from "../system-health/runtime-publication-guard.js";
import { prepareImmutableGeneration, activateImmutableGeneration, readPinnedImmutableGeneration } from "./runtime-immutable-generation.js";
import { prepareSettlementRevision, activateSettlementRevision } from "./runtime-settlement-generation.js";
import { athensDayKey, shiftDay } from "../core/daykey.js";
import { validatePlanCShadowExportPayload } from "../value/plan-c-shadow-export.js";
import { assertArchivedValueRelease } from "../core/archived-value-release.js";
import { assertOccurrenceRuntimePublicationAdmission } from "../core/occurrence-runtime-publication-admission.js";
import { fetchRuntimeGithubRead } from "../core/github-runtime-read.js";
import { assertOwnerRuntimePublicationAuthorization } from "../core/runtime-owner-publication-authorization.js";

const DEFAULT_REPO = process.env.SNAPSHOT_SYNC_REPO || "pierros1402/Ai-MatchLab-ultra-ui-new";
const DEFAULT_REF = process.env.SNAPSHOT_SYNC_BRANCH || "main";
const USER_AGENT = "aimatchlab-strict-snapshot-sync/2";
const FETCH_TIMEOUT_MS = Number(process.env.SNAPSHOT_SYNC_FETCH_TIMEOUT_MS || 30000);
const CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.SNAPSHOT_SYNC_CONCURRENCY || 4)));
const MULTI_ODDS_DAYS_FORWARD = Math.max(0, Number(process.env.SNAPSHOT_SYNC_MULTI_ODDS_DAYS || 7));
const SHA_RE = /^[0-9a-f]{40}$/i;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const CORE_OPTIONAL_FILES = [
  "fixtures-all.json",
  "odds.json",
  "freshness-report.json",
  "invariant-report.json"
];

function log(...args) {
  console.error("[snapshot-sync]", ...args);
}

function safeName(value) {
  const name = String(value || "");
  return /^[A-Za-z0-9._~-]+\.json$/.test(name) && !name.includes("..")
    ? name
    : null;
}

function parseJsonBuffer(buffer, label) {
  try {
    return JSON.parse(Buffer.from(buffer).toString("utf8"));
  } catch (error) {
    throw new Error(`${label}_json_invalid:${error?.message || error}`);
  }
}

export const REQUIRED_VALUE_COMPARISON_PLANS =
  Object.freeze(["A", "A2", "B", "B2"]);

// A historical release may legitimately lack a comparison from before its
// original publication. Never relax this for the pinned release's latest day.
export function publicationOrderRejection({ day, promoteLatest, activeLatest, activeManifest, manifest }) {
  const validDay = v => typeof v === "string" && DAY_RE.test(v) &&
    Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
  const validManifest = v => v && v.date === day &&
    typeof v.hash === "string" && /^[a-f0-9]{64}$/i.test(v.hash) &&
    typeof v.generatedAt === "string" && Number.isFinite(Date.parse(v.generatedAt));
  if (!validDay(day) || !validManifest(manifest)) return "publication_order_invalid_incoming";
  if (promoteLatest && activeLatest !== undefined) {
    if (!validDay(activeLatest?.date) || typeof activeLatest.hash !== "string" ||
        !/^[a-f0-9]{64}$/i.test(activeLatest.hash)) return "publication_order_invalid_active_day";
    if (activeLatest.date > day) return "publication_order_latest_day_regression";
    if (activeLatest.date === day && (!activeManifest ||
        activeLatest.hash.toLowerCase() !== String(activeManifest.hash).toLowerCase()))
      return "publication_order_active_pointer_unbound";
  }
  if (activeManifest !== undefined) {
    if (!validManifest(activeManifest)) return "publication_order_invalid_manifest_evidence";
    const previous = Date.parse(activeManifest.generatedAt), incoming = Date.parse(manifest.generatedAt);
    if (incoming < previous || (incoming === previous &&
        activeManifest.hash.toLowerCase() !== manifest.hash.toLowerCase()))
      return "publication_order_manifest_regression_or_conflict";
  }
  return null;
}

// Read only while the exclusive publication marker is held.
export async function inspectPublicationOrder({ dataRoot, targetDayDir, day, promoteLatest, manifest }) {
  async function optionalJson(file) {
    try { return JSON.parse(await fsp.readFile(file, "utf8")); }
    catch (error) { if (error?.code === "ENOENT") return undefined; throw error; }
  }
  const activeLatest = promoteLatest
    ? await optionalJson(path.join(dataRoot, "deploy-snapshots", "latest.json")) : undefined;
  const activeManifest = await optionalJson(path.join(targetDayDir, "manifest.json"));
  if (activeManifest === undefined) {
    try { await fsp.lstat(targetDayDir); return "publication_order_missing_active_manifest"; }
    catch (error) { if (error?.code !== "ENOENT") throw error; }
  } else if (!validateDeploySnapshotManifest(activeManifest, day).ok) {
    return "publication_order_invalid_manifest_evidence";
  }
  return publicationOrderRejection({ day, promoteLatest, activeLatest, activeManifest, manifest });
}

// A newer timestamp alone cannot authorize a divergent Git release.
// GitHub's compare URL is bound to the exact requested immutable endpoints.
export async function fetchPublicationAncestry(repo, previousRef, incomingRef) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ||
      !SHA_RE.test(previousRef) || !SHA_RE.test(incomingRef))
    throw new Error("publication_order_ancestry_locator_invalid");
  // A commit lookup independently binds the incoming object. The comparison
  // response may be paginated, so its last listed commit is not a head proof.
  const head = await fetchWithTimeout(`https://api.github.com/repos/${repo}/commits/${incomingRef}`);
  if (!head.ok || (await head.json())?.sha !== incomingRef)
    throw new Error("publication_order_ancestry_head_unbound");
  const response = await fetchWithTimeout(
    `https://api.github.com/repos/${repo}/compare/${previousRef}...${incomingRef}?per_page=1`
  );
  if (!response.ok) throw new Error("publication_order_ancestry_http_failure");
  return response.json();
}

export function publicationAncestryProven(proof, previousRef, incomingRef) {
  return typeof previousRef === "string" && SHA_RE.test(previousRef) &&
    typeof incomingRef === "string" && SHA_RE.test(incomingRef) &&
    proof?.status === "ahead" && proof?.behind_by === 0 &&
    Number.isInteger(proof?.ahead_by) && proof.ahead_by > 0 &&
    proof?.base_commit?.sha === previousRef &&
    proof?.merge_base_commit?.sha === previousRef;
}

export function publicationWitnessBinding({ day, ref, manifest, activeManifest, state, pinned }) {
  const validEntry = entry => entry && typeof entry.ref === "string" && SHA_RE.test(entry.ref) &&
    typeof entry.manifestHash === "string" && entry.manifestHash === activeManifest?.hash &&
    entry.generatedAt === activeManifest?.generatedAt;
  if (state !== undefined && (!state || state.schema !== "ai-matchlab.runtime-snapshot-sync.v2" ||
      !state.days || typeof state.days !== "object" || Array.isArray(state.days)))
    return { rejection: "publication_order_witness_invalid" };
  const hasEntry = state !== undefined && Object.hasOwn(state.days, day);
  const entry = hasEntry ? state.days[day] : undefined;
  if (!activeManifest) {
    return hasEntry || pinned ? { rejection: "publication_order_witness_without_manifest" } : { previousRef: null };
  }
  if (hasEntry && !validEntry(entry)) return { rejection: "publication_order_witness_unbound" };
  if (pinned && (!validEntry(pinned) || (hasEntry && pinned.ref !== entry.ref)))
    return { rejection: "publication_order_generation_unbound" };
  const previous = entry || pinned;
  if (!previous) {
    // Even identical manifest hashes do not bind every runtime mirror.
    // Legacy adoption therefore needs separately qualified evidence.
    return { rejection: "publication_order_legacy_witness_required" };
  }
  if (previous.ref === ref && (activeManifest.hash !== manifest.hash ||
      activeManifest.generatedAt !== manifest.generatedAt))
    return { rejection: "publication_order_same_ref_conflict" };
  return { previousRef: previous.ref };
}

// Read the witness and verified generation under the same exclusive guard
// as the manifest ordering check. An absent pointer is not corrupt evidence.
export async function inspectPublicationAncestry({ dataRoot, targetDayDir, day, repo, ref, manifest,
  compare = (previousRef, incomingRef) => fetchPublicationAncestry(repo, previousRef, incomingRef)
}) {
  async function optionalJson(file) {
    try { return JSON.parse(await fsp.readFile(file, "utf8")); }
    catch (error) { if (error?.code === "ENOENT") return undefined; throw error; }
  }
  const state = await optionalJson(path.join(dataRoot, "deploy-snapshots", "runtime-sync-state.json"));
  const activeManifest = await optionalJson(path.join(targetDayDir, "manifest.json"));
  let pinned;
  // Do not change the existing reader's error contract for other consumers.
  // Inspect the pointer itself to distinguish absence from malformed content.
  const pointer = path.join(dataRoot, ".snapshot-sync", "immutable-generations", day, "current.json");
  let pointerPresent = true;
  try { await fsp.lstat(pointer); }
  catch (error) { if (error?.code === "ENOENT") pointerPresent = false; else throw error; }
  if (pointerPresent) {
    const generation = await readPinnedImmutableGeneration(dataRoot, day);
    const pinnedManifest = JSON.parse(await fsp.readFile(path.join(generation.directory, "manifest.json"), "utf8"));
    if (!validateDeploySnapshotManifest(pinnedManifest, day).ok || pinnedManifest.hash !== generation.manifestHash)
      return "publication_order_generation_unbound";
    pinned = { ref: generation.ref, manifestHash: generation.manifestHash, generatedAt: pinnedManifest.generatedAt };
  }
  const binding = publicationWitnessBinding({ day, ref, manifest, activeManifest, state, pinned });
  if (binding.rejection) return binding.rejection;
  if (!binding.previousRef || binding.previousRef === ref) return null;
  let proof;
  try { proof = await compare(binding.previousRef, ref); }
  catch { return "publication_order_ancestry_unavailable"; }
  return publicationAncestryProven(proof, binding.previousRef, ref)
    ? null : "publication_order_ancestry_unproven";
}

// A settlement revision keeps the snapshot ref unchanged. Its own ref is
// separately authoritative for comparison ordering.
// Keep pointerless settlement history separate from the snapshot witness.
// The marker protects the two mirrors and this witness as one transaction.
function legacySettlementWitnessPath(dataRoot, day) {
  return path.join(dataRoot, ".snapshot-sync", "legacy-settlement-witnesses", day + ".json");
}

export function legacySettlementWitnessRef(witness, {day, snapshotRef, manifestHash, bytes}) {
  if (!witness || witness.schema !== "aiml.legacy-settlement-witness.v1" ||
      witness.day !== day || witness.snapshotRef !== snapshotRef ||
      witness.manifestHash !== manifestHash || typeof witness.settlementRef !== "string" ||
      !SHA_RE.test(witness.settlementRef) || !Buffer.isBuffer(bytes) ||
      witness.comparisonSha256 !== createHash("sha256").update(bytes).digest("hex"))
    return null;
  return witness.settlementRef;
}

export async function persistLegacySettlementWitness({dataRoot, day, ref, bytes}) {
  const pointer = path.join(dataRoot, ".snapshot-sync", "immutable-generations", day, "current.json");
  try { await fsp.lstat(pointer); throw new Error("legacy_settlement_pointer_present"); }
  catch (error) { if (error?.code !== "ENOENT") throw error; }
  const manifest = JSON.parse(await fsp.readFile(path.join(dataRoot,"deploy-snapshots",day,"manifest.json"),"utf8"));
  const state = JSON.parse(await fsp.readFile(path.join(dataRoot,"deploy-snapshots","runtime-sync-state.json"),"utf8"));
  if (!validateDeploySnapshotManifest(manifest,day).ok) throw new Error("legacy_settlement_manifest_invalid");
  const binding = publicationWitnessBinding({day,ref,manifest,activeManifest:manifest,state});
  if (binding.rejection || !binding.previousRef) throw new Error("legacy_settlement_snapshot_unbound");
  for (const file of [path.join(dataRoot,"value-comparison",day+".json"),
      path.join(dataRoot,"deploy-snapshots",day,"runtime","value-comparison.json")])
    if (!(await fsp.readFile(file)).equals(bytes)) throw new Error("legacy_settlement_mirror_unbound");
  const witness = {schema:"aiml.legacy-settlement-witness.v1",day,snapshotRef:binding.previousRef,
    manifestHash:manifest.hash,settlementRef:ref,comparisonSha256:createHash("sha256").update(bytes).digest("hex")};
  await writeFileAtomic(legacySettlementWitnessPath(dataRoot,day),Buffer.from(JSON.stringify(witness)+"\n"));
  return witness;
}

export async function inspectSettlementOrder({ dataRoot, day, ref, repo, comparisonBytes,
  fetchPriorComparison = previousRef => fetchBuffer(rawUrl(repo, previousRef, `data/value-comparison/${day}.json`), {optional:true}),
  compare = (previousRef, incomingRef) => fetchPublicationAncestry(repo, previousRef, incomingRef)
}) {
  async function optionalBytes(file) {
    try { return await fsp.readFile(file); }
    catch (error) { if (error?.code === "ENOENT") return undefined; throw error; }
  }
  const pointer = path.join(dataRoot, ".snapshot-sync", "immutable-generations", day, "current.json");
  try { await fsp.lstat(pointer); }
  catch (error) {
    if (error?.code !== "ENOENT") throw error;
    // No implicit adoption of legacy bytes: a prior snapshot witness and
    // exact immutable Git comparison bytes must jointly bind both mirrors.
    const mirror = await optionalBytes(path.join(dataRoot, "value-comparison", day + ".json"));
    const embedded = await optionalBytes(path.join(dataRoot, "deploy-snapshots", day, "runtime", "value-comparison.json"));
    if (mirror === undefined && embedded === undefined) {
      // A receipt without its payload is evidence of loss, not fresh bootstrap.
      if (await optionalBytes(legacySettlementWitnessPath(dataRoot,day)) !== undefined)
        return "settlement_order_legacy_witness_unbound";
      return null;
    }
    if (mirror === undefined || embedded === undefined || !mirror.equals(embedded))
      return "settlement_order_mirror_unbound";
    const manifestBytes = await optionalBytes(path.join(dataRoot, "deploy-snapshots", day, "manifest.json"));
    const stateBytes = await optionalBytes(path.join(dataRoot, "deploy-snapshots", "runtime-sync-state.json"));
    if (!manifestBytes || !stateBytes) return "settlement_order_legacy_witness_required";
    const activeManifest = JSON.parse(manifestBytes.toString("utf8"));
    const state = JSON.parse(stateBytes.toString("utf8"));
    if (!validateDeploySnapshotManifest(activeManifest, day).ok) return "settlement_order_legacy_manifest_invalid";
    const binding = publicationWitnessBinding({day,ref,manifest:activeManifest,activeManifest,state});
    if (binding.rejection || !binding.previousRef) return "settlement_order_legacy_witness_required";
    const legacyWitnessBytes = await optionalBytes(legacySettlementWitnessPath(dataRoot,day));
    let priorRef = binding.previousRef;
    if (legacyWitnessBytes !== undefined) {
      priorRef = legacySettlementWitnessRef(JSON.parse(legacyWitnessBytes.toString("utf8")),
        {day,snapshotRef:binding.previousRef,manifestHash:activeManifest.hash,bytes:mirror});
      if (!priorRef) return "settlement_order_legacy_witness_unbound";
    }
    let prior;
    try { prior = await fetchPriorComparison(priorRef); }
    catch { return "settlement_order_ancestry_unavailable"; }
    if (!Buffer.isBuffer(prior) || !prior.equals(mirror))
      return "settlement_order_legacy_witness_required";
    if (!Buffer.isBuffer(comparisonBytes)) return "settlement_order_comparison_removal";
    if (priorRef === ref)
      return prior.equals(comparisonBytes) ? null : "settlement_order_same_ref_conflict";
    let proof;
    try { proof = await compare(priorRef, ref); }
    catch { return "settlement_order_ancestry_unavailable"; }
    return publicationAncestryProven(proof, priorRef, ref)
      ? null : "settlement_order_ancestry_unproven";
  }
  const pinned = await readPinnedImmutableGeneration(dataRoot, day);
  const bytes = await optionalBytes(path.join(pinned.directory, "runtime", "value-comparison.json"));
  const provenanceBytes = await optionalBytes(path.join(pinned.directory, "runtime", "settlement-source.json"));
  let previousRef = pinned.ref;
  if (provenanceBytes !== undefined) {
    const provenance = JSON.parse(provenanceBytes.toString("utf8"));
    if (provenance?.schema !== "aiml.runtime-settlement-provenance.v35l" ||
        provenance.day !== day || typeof provenance.settlementRef !== "string" ||
        !SHA_RE.test(provenance.settlementRef) || bytes === undefined ||
        provenance.comparisonSha256 !== createHash("sha256").update(bytes).digest("hex"))
      return "settlement_order_provenance_unbound";
    previousRef = provenance.settlementRef;
  }
  for (const file of [
    path.join(dataRoot, "value-comparison", day + ".json"),
    path.join(dataRoot, "deploy-snapshots", day, "runtime", "value-comparison.json")
  ]) {
    const mirror = await optionalBytes(file);
    if ((mirror === undefined) !== (bytes === undefined) ||
        (mirror !== undefined && !mirror.equals(bytes))) return "settlement_order_mirror_unbound";
  }
  if (bytes !== undefined && !Buffer.isBuffer(comparisonBytes)) return "settlement_order_comparison_removal";
  if (previousRef === ref) {
    if ((bytes === undefined) !== (comparisonBytes === undefined) ||
        (bytes !== undefined && !bytes.equals(comparisonBytes))) return "settlement_order_same_ref_conflict";
    return null;
  }
  let proof;
  try { proof = await compare(previousRef, ref); }
  catch { return "settlement_order_ancestry_unavailable"; }
  return publicationAncestryProven(proof, previousRef, ref) ? null : "settlement_order_ancestry_unproven";
}

async function rejectSettlementOrder(dataRoot, publication, rejection) {
  if (["settlement_order_ancestry_unavailable", "settlement_order_ancestry_unproven",
       "settlement_order_legacy_witness_required"].includes(rejection))
    await finishPublication(dataRoot, publication);
  throw new Error(rejection);
}

export function shouldSyncRollingOddsForRelease(promoteLatest) {
  return promoteLatest === true;
}

export function isHistoricalSnapshotComparisonOptional(day, latest) {
  const target = String(day || "");
  const latestDay = String(latest?.date || "");
  return DAY_RE.test(target) && DAY_RE.test(latestDay) && latestDay > target;
}

function explicitUnrecoverablePlanAGap(payload) {
  return Boolean(
    payload?.comparisonEligible === false &&
    payload?.planAAvailability?.status === "unrecoverable" &&
    typeof payload?.planAAvailability?.reason === "string" &&
    payload.planAAvailability.reason.trim().length > 0 &&
    payload?.plans?.A === null &&
    ["A2", "B", "B2"].every(
      planKey =>
        payload?.plans?.[planKey] &&
        typeof payload.plans[planKey] === "object"
    )
  );
}

export function validateValueComparisonPayload(
  payload,
  day
) {
  if (
    payload?.ok !== true ||
    payload?.date !== day
  ) {
    throw new Error("value_comparison_contract_failed");
  }

  const missingPlans =
    REQUIRED_VALUE_COMPARISON_PLANS.filter(
      planKey =>
        !payload?.plans?.[planKey] ||
        typeof payload.plans[planKey] !== "object"
    );

  if (missingPlans.length === 0) {
    return payload;
  }

  if (explicitUnrecoverablePlanAGap(payload)) {
    return payload;
  }

  throw new Error(
    `value_comparison_four_plan_contract_failed:${missingPlans.join(",")}`
  );
}

async function fetchWithTimeout(url, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetchRuntimeGithubRead(url, {
      ...init,
      signal: controller.signal,
      headers: {
        "user-agent": USER_AGENT,
        accept: "application/vnd.github+json,application/json,text/plain,*/*",
        ...(init.headers || {})
      }
    }, {
      repo: DEFAULT_REPO,
      token: process.env.SNAPSHOT_SYNC_GITHUB_READ_TOKEN || "",
      onBudget: budget => log("GITHUB_REST_READ_BUDGET=" + JSON.stringify(budget))
    });
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error(`fetch_timeout:${url}`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// Shared by snapshot, comparison and Plan C child-process writers. The
// evidence is checked inside the Engine, before staging or artifact reads.
export async function assertRuntimeOccurrencePublicationAdmission(repo, ref) {
  return assertOccurrenceRuntimePublicationAdmission({ repo, ref, fetchImpl: fetchWithTimeout });
}

export async function assertRuntimeOwnerPublicationAuthorization(repo, ref) {
  return assertOwnerRuntimePublicationAuthorization({
    repo, ref, ownerRepo: DEFAULT_REPO,
    fetchImpl: url => fetchWithTimeout(url, {cache:"no-store",headers:{"cache-control":"no-cache"}})
  });
}

// Only call after readers drain and all ordering/staging checks succeed,
// immediately before the first served-data mutation. An unavailable or revoked
// owner proof can release this exact ticket because no live data was touched.
// Never call after mutation: a failed transaction must retain the HOLD.
export async function revalidateRuntimeOwnerBeforeMutation(dataRoot, publication, repo, ref) {
  try {
    return await assertRuntimeOwnerPublicationAuthorization(repo, ref);
  } catch (error) {
    await finishPublication(dataRoot, publication);
    throw error;
  }
}

async function fetchBuffer(url, { optional = false } = {}) {
  const response = await fetchWithTimeout(url);
  if (optional && response.status === 404) return null;
  if (!response.ok) throw new Error(`fetch_failed:${response.status}:${url}`);
  return Buffer.from(await response.arrayBuffer());
}

function rawUrl(repo, ref, repoPath) {
  const encodedPath = String(repoPath)
    .split("/")
    .map(segment => encodeURIComponent(segment))
    .join("/");
  return `https://raw.githubusercontent.com/${repo}/${ref}/${encodedPath}`;
}

export async function resolveImmutableGithubRef(ref = DEFAULT_REF, repo = DEFAULT_REPO) {
  const requested = String(ref || DEFAULT_REF).trim();
  if (SHA_RE.test(requested)) return requested.toLowerCase();
  if (!/^[A-Za-z0-9._/-]+$/.test(requested)) {
    throw new Error("snapshot_ref_invalid");
  }

  const response = await fetchWithTimeout(
    `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(requested)}`
  );
  if (!response.ok) throw new Error(`snapshot_ref_resolution_failed:${response.status}`);
  const payload = await response.json();
  const sha = String(payload?.sha || "").toLowerCase();
  if (!SHA_RE.test(sha)) throw new Error("snapshot_ref_resolution_invalid_sha");
  return sha;
}

async function ensureEmptyDir(dir) {
  await fsp.rm(dir, { recursive: true, force: true });
  await fsp.mkdir(dir, { recursive: true });
}

async function writeFileAtomic(filePath, buffer) {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  await fsp.writeFile(tmp, buffer);
  await fsp.rename(tmp, filePath);
}

async function runPool(tasks, concurrency = CONCURRENCY) {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, tasks.length || 1) }, async () => {
    while (cursor < tasks.length) {
      const index = cursor;
      cursor += 1;
      await tasks[index]();
    }
  });
  await Promise.all(workers);
}

export function expectedCoreFiles(manifest) {
  const required = new Set(["manifest.json"]);
  const fixtures = safeName(manifest?.files?.fixtures || "fixtures.json");
  const value = safeName(manifest?.files?.value || "value.json");
  const valueAudit = manifest?.files?.valueAudit
    ? safeName(manifest.files.valueAudit)
    : null;
  const planCShadow = manifest?.files?.planCShadow
    ? safeName(manifest.files.planCShadow)
    : null;
  const planCShadowAudit = manifest?.files?.planCShadowAudit
    ? safeName(manifest.files.planCShadowAudit)
    : null;

  if (
    !fixtures ||
    !value ||
    (manifest?.files?.valueAudit && !valueAudit) ||
    (manifest?.files?.planCShadow && !planCShadow) ||
    (manifest?.files?.planCShadowAudit && !planCShadowAudit)
  ) {
    throw new Error("manifest_core_file_name_invalid");
  }

  required.add(fixtures);
  required.add(value);
  if (valueAudit) required.add(valueAudit);
  if (planCShadow) required.add(planCShadow);
  if (planCShadowAudit) required.add(planCShadowAudit);

  return {
    required: [...required].sort(),
    optional: CORE_OPTIONAL_FILES.filter(name => !required.has(name))
  };
}

async function existingFileMatches(filePath, expectedSha, expectedBytes) {
  if (!fs.existsSync(filePath)) return false;
  try {
    const buffer = await fsp.readFile(filePath);
    if (Number.isFinite(expectedBytes) && canonicalTextBuffer(buffer).length !== expectedBytes) {
      return false;
    }
    if (expectedSha && canonicalBufferSha256(buffer) !== String(expectedSha).toLowerCase()) {
      return false;
    }
    return Boolean(expectedSha || Number.isFinite(expectedBytes));
  } catch {
    return false;
  }
}

async function copyOrDownload({ sourcePath, destinationPath, url, sha256, bytes, stats, optional = false }) {
  if (await existingFileMatches(sourcePath, sha256, bytes)) {
    await fsp.mkdir(path.dirname(destinationPath), { recursive: true });
    await fsp.copyFile(sourcePath, destinationPath);
    stats.filesReused += 1;
    return true;
  }

  const buffer = await fetchBuffer(url, { optional });
  if (buffer === null) return false;

  if (Number.isFinite(bytes) && canonicalTextBuffer(buffer).length !== bytes) {
    throw new Error(`download_bytes_mismatch:${path.basename(destinationPath)}`);
  }
  if (sha256 && canonicalBufferSha256(buffer) !== String(sha256).toLowerCase()) {
    throw new Error(`download_sha256_mismatch:${path.basename(destinationPath)}`);
  }

  await fsp.mkdir(path.dirname(destinationPath), { recursive: true });
  await fsp.writeFile(destinationPath, buffer);
  stats.filesDownloaded += 1;
  stats.bytesDownloaded += buffer.length;
  return true;
}

function rowsOfFixtures(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.fixtures)) return payload.fixtures;
  if (Array.isArray(payload?.matches)) return payload.matches;
  return [];
}

function rowsOfValue(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.picks)) return payload.picks;
  return [];
}

export async function validateStagedRelease(stageDayDir, manifest) {
  const validation = validateDeploySnapshotManifest(manifest, manifest.date);
  if (!validation.ok) {
    throw new Error(`manifest_contract_failed:${validation.errors.join(",")}`);
  }

  const manifestFile = path.join(stageDayDir, "manifest.json");
  const fixturesName = manifest.files?.fixtures || "fixtures.json";
  const valueName = manifest.files?.value || "value.json";
  const fixturesFile = path.join(stageDayDir, fixturesName);
  const valueFile = path.join(stageDayDir, valueName);
  const planCShadowName = manifest.files?.planCShadow || null;
  const planCShadowFile = planCShadowName ? path.join(stageDayDir, planCShadowName) : null;
  const detailsDir = path.join(stageDayDir, "details");

  for (const required of [manifestFile, fixturesFile, valueFile]) {
    if (!fs.existsSync(required)) throw new Error(`staged_required_file_missing:${path.basename(required)}`);
  }

  const fixtures = parseJsonBuffer(await fsp.readFile(fixturesFile), "fixtures");
  const value = parseJsonBuffer(await fsp.readFile(valueFile), "value");
  assertArchivedValueRelease({day:manifest.date,stageDir:stageDayDir,
    receiptFile:resolveDataPath('history-resolutions',manifest.date,'original-value-restoration.v1.json')});
  const fixtureCount = rowsOfFixtures(fixtures).length;
  const valueCount = rowsOfValue(value).length;

  if (fixtureCount !== Number(manifest.counts?.fixtures || 0)) {
    throw new Error(`staged_fixture_count_mismatch:${fixtureCount}:${manifest.counts?.fixtures}`);
  }
  if (valueCount !== Number(manifest.counts?.valuePicks || 0)) {
    throw new Error(`staged_value_count_mismatch:${valueCount}:${manifest.counts?.valuePicks}`);
  }

  if (planCShadowFile) {
    if (!fs.existsSync(planCShadowFile)) throw new Error(`staged_required_file_missing:${planCShadowName}`);
    const planCShadow = parseJsonBuffer(await fsp.readFile(planCShadowFile), "plan-c-shadow");
    const planCValidation = validatePlanCShadowExportPayload(planCShadow, manifest.date);
    if (!planCValidation.ok) throw new Error(`staged_plan_c_shadow_contract_failed:${planCValidation.errors.join(",")}`);
    if (planCValidation.count !== Number(manifest.counts?.planCShadowPredictions || 0)) {
      throw new Error(`staged_plan_c_shadow_count_mismatch:${planCValidation.count}:${manifest.counts?.planCShadowPredictions}`);
    }
    if (planCValidation.pickCount !== Number(manifest.counts?.planCShadowPicks || 0)) {
      throw new Error(`staged_plan_c_shadow_pick_count_mismatch:${planCValidation.pickCount}:${manifest.counts?.planCShadowPicks}`);
    }
  }

  const actualDetails = fs.existsSync(detailsDir)
    ? (await fsp.readdir(detailsDir)).filter(name => name.endsWith(".json")).sort()
    : [];
  const expectedDetails = validation.detailFiles;
  if (JSON.stringify(actualDetails) !== JSON.stringify(expectedDetails)) {
    throw new Error("staged_detail_set_mismatch");
  }

  for (const row of manifest.details) {
    const filePath = path.join(detailsDir, row.file);
    const buffer = await fsp.readFile(filePath);
    const bytes = canonicalTextBuffer(buffer).length;
    if (bytes !== Number(row.bytes)) throw new Error(`staged_detail_bytes_mismatch:${row.file}`);
    if (row.sha256 && canonicalBufferSha256(buffer) !== String(row.sha256).toLowerCase()) {
      throw new Error(`staged_detail_sha256_mismatch:${row.file}`);
    }
  }

  for (const [name, sha] of Object.entries(manifest.fileHashes || {})) {
    const safe = safeName(name);
    if (!safe) throw new Error(`manifest_file_hash_name_invalid:${name}`);
    const filePath = path.join(stageDayDir, safe);
    if (!fs.existsSync(filePath)) throw new Error(`manifest_hashed_file_missing:${safe}`);
    const actual = canonicalBufferSha256(await fsp.readFile(filePath));
    if (actual !== String(sha).toLowerCase()) throw new Error(`manifest_file_hash_mismatch:${safe}`);
  }

  const recomputed = computeDeploySnapshotManifestHash(manifest);
  if (recomputed !== String(manifest.hash).toLowerCase()) {
    throw new Error("staged_manifest_hash_mismatch");
  }

  return { fixtureCount, valueCount, detailCount: actualDetails.length };
}

function isCrossDeviceRename(error) {
  return error?.code === "EXDEV";
}

async function statOrNull(filePath) {
  try {
    return await fsp.stat(filePath);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

async function syncDirectoryByCopy(sourceDir, targetDir) {
  await fsp.mkdir(targetDir, { recursive: true });

  const sourceNames = (await fsp.readdir(sourceDir)).sort();
  const targetNames = (await fsp.readdir(targetDir)).sort();
  const sourceSet = new Set(sourceNames);

  for (const name of targetNames) {
    if (sourceSet.has(name)) continue;
    await fsp.rm(path.join(targetDir, name), { recursive: true, force: true });
  }

  for (const name of sourceNames) {
    const sourcePath = path.join(sourceDir, name);
    const targetPath = path.join(targetDir, name);
    const sourceStat = await fsp.stat(sourcePath);
    const targetStat = await statOrNull(targetPath);

    if (sourceStat.isDirectory()) {
      if (targetStat && !targetStat.isDirectory()) {
        await fsp.rm(targetPath, { recursive: true, force: true });
      } else if (!targetStat && fs.existsSync(targetPath)) {
        await fsp.rm(targetPath, { recursive: true, force: true });
      }
      await fsp.mkdir(targetPath, { recursive: true });
      await syncDirectoryByCopy(sourcePath, targetPath);
      continue;
    }

    if (!sourceStat.isFile()) {
      throw new Error(`snapshot_promotion_unsupported_entry:${sourcePath}`);
    }

    if (targetStat?.isDirectory()) {
      await fsp.rm(targetPath, { recursive: true, force: true });
    } else if (!targetStat && fs.existsSync(targetPath)) {
      await fsp.rm(targetPath, { recursive: true, force: true });
    }
    await fsp.copyFile(sourcePath, targetPath);
  }
}

async function verifyDirectoryCopy(sourceDir, targetDir) {
  const sourceNames = (await fsp.readdir(sourceDir)).sort();
  const targetNames = (await fsp.readdir(targetDir)).sort();
  if (JSON.stringify(sourceNames) !== JSON.stringify(targetNames)) {
    throw new Error("snapshot_promotion_copy_set_mismatch");
  }

  for (const name of sourceNames) {
    const sourcePath = path.join(sourceDir, name);
    const targetPath = path.join(targetDir, name);
    const sourceStat = await fsp.stat(sourcePath);
    const targetStat = await fsp.stat(targetPath);

    if (sourceStat.isDirectory()) {
      if (!targetStat.isDirectory()) {
        throw new Error(`snapshot_promotion_copy_type_mismatch:${name}`);
      }
      await verifyDirectoryCopy(sourcePath, targetPath);
      continue;
    }

    if (!sourceStat.isFile() || !targetStat.isFile()) {
      throw new Error(`snapshot_promotion_copy_type_mismatch:${name}`);
    }

    const [sourceBuffer, targetBuffer] = await Promise.all([
      fsp.readFile(sourcePath),
      fsp.readFile(targetPath)
    ]);
    if (!sourceBuffer.equals(targetBuffer)) {
      throw new Error(`snapshot_promotion_copy_bytes_mismatch:${name}`);
    }
  }
}

async function restoreBackupDirectory(backupDir, targetDayDir, options = {}) {
  if (typeof options.restoreBackup === "function") {
    return options.restoreBackup(backupDir, targetDayDir);
  }
  await syncDirectoryByCopy(backupDir, targetDayDir);
  await verifyDirectoryCopy(backupDir, targetDayDir);
}

async function promoteDirectoryInPlace(stageDayDir, targetDayDir, rollbackDir, options = {}) {
  const targetExists = fs.existsSync(targetDayDir);
  if (options.retainBackup && fs.existsSync(rollbackDir)) {
    throw new Error("retained_backup_preexisting_hold");
  }
  if (!options.retainBackup) {
    await fsp.rm(rollbackDir, { recursive: true, force: true });
  }

  if (targetExists) {
    await syncDirectoryByCopy(targetDayDir, rollbackDir);
    await verifyDirectoryCopy(targetDayDir, rollbackDir);
  }

  try {
    await syncDirectoryByCopy(stageDayDir, targetDayDir);
    await verifyDirectoryCopy(stageDayDir, targetDayDir);
    await fsp.rm(stageDayDir, { recursive: true, force: true });
    if (!options.retainBackup) {
      await fsp.rm(rollbackDir, { recursive: true, force: true });
    }
  } catch (error) {
    let rollbackError = null;
    try {
      if (targetExists && fs.existsSync(rollbackDir)) {
        await restoreBackupDirectory(rollbackDir, targetDayDir, options);
      } else if (!targetExists) {
        await fsp.rm(targetDayDir, { recursive: true, force: true });
      }
    } catch (restoreError) {
      rollbackError = restoreError;
    }

    if (!rollbackError) {
      await fsp.rm(rollbackDir, { recursive: true, force: true }).catch(() => {});
    }

    if (rollbackError) {
      throw new AggregateError([error, rollbackError], "snapshot_promotion_rollback_failed");
    }
    throw error;
  }
}

export async function promoteDirectory(stageDayDir, targetDayDir, backupDir, options = {}) {
  const rename = typeof options.rename === "function" ? options.rename : fsp.rename;
  if (options.retainBackup && fs.existsSync(backupDir)) {
    throw new Error("retained_backup_preexisting_hold");
  }
  if (!options.retainBackup) {
    await fsp.rm(backupDir, { recursive: true, force: true });
  }
  const targetExists = fs.existsSync(targetDayDir);
  let targetMovedToBackup = false;

  try {
    if (targetExists) {
      await rename(targetDayDir, backupDir);
      targetMovedToBackup = true;
    }
    await rename(stageDayDir, targetDayDir);
    if (!options.retainBackup) {
      await fsp.rm(backupDir, { recursive: true, force: true });
    }
    return;
  } catch (error) {
    if (targetMovedToBackup && !fs.existsSync(targetDayDir) && fs.existsSync(backupDir)) {
      try {
        await restoreBackupDirectory(backupDir, targetDayDir, options);
        await fsp.rm(backupDir, { recursive: true, force: true });
        targetMovedToBackup = false;
      } catch (restoreError) {
        throw new AggregateError([error, restoreError], "snapshot_promotion_rollback_failed");
      }
    }

    if (!isCrossDeviceRename(error)) throw error;

    await promoteDirectoryInPlace(stageDayDir, targetDayDir, backupDir, options);
    if (!options.retainBackup) {
      await fsp.rm(backupDir, { recursive: true, force: true });
    }
  }
}

async function updateRuntimeSyncState({ day, ref, manifest, latestPromoted, stats }) {
  const file = resolveDataPath("deploy-snapshots", "runtime-sync-state.json");
  let current = {};
  try {
    current = JSON.parse(await fsp.readFile(file, "utf8"));
  } catch {
    current = {};
  }

  const days = current?.days && typeof current.days === "object" ? current.days : {};
  days[day] = {
    ref,
    manifestHash: manifest.hash,
    generatedAt: manifest.generatedAt || null,
    synchronizedAt: new Date().toISOString(),
    latestPromoted,
    filesDownloaded: stats.filesDownloaded,
    filesReused: stats.filesReused
  };

  await writeFileAtomic(file, Buffer.from(JSON.stringify({
    schema: "ai-matchlab.runtime-snapshot-sync.v2",
    updatedAt: new Date().toISOString(),
    latestDay: latestPromoted ? day : current?.latestDay || null,
    latestRef: latestPromoted ? ref : current?.latestRef || null,
    days
  }, null, 2)));
}

export function validateRuntimeCoverageFoundationArtifact(buffer, { kind, day }) {
  const payload = parseJsonBuffer(buffer, kind);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error(`runtime_${kind}_not_object`);
  }
  if (String(payload.dayKey || "") !== day) {
    throw new Error(`runtime_${kind}_day_mismatch`);
  }
  if (kind === "coverage") {
    const proof = payload.activeCompetitionCompleteness;
    if (!proof || proof.schema !== "ai-matchlab.active-competition-completeness.v1" ||
        typeof proof.proven !== "boolean") {
      throw new Error("runtime_coverage_contract_invalid");
    }
  } else if (kind === "foundation") {
    if (typeof payload.modelReady !== "boolean" ||
        typeof payload.publicationReady !== "boolean") {
      throw new Error("runtime_foundation_contract_invalid");
    }
  } else {
    throw new Error("runtime_diagnostic_kind_unknown");
  }
  return payload;
}

export async function stageRuntimeReleaseArtifacts({
  repo,
  ref,
  day,
  stageDayDir,
  stats,
  requireDiagnostics,
  allowMissingHistoricalComparison = false,
  fetchArtifact = fetchBuffer
}) {
  const runtimeDir = path.join(stageDayDir, "runtime");
  await fsp.mkdir(runtimeDir, { recursive: true });

  // Value comparison is part of the served day release for every synchronized day.
  const comparisonBuffer = await fetchArtifact(
    rawUrl(repo, ref, `data/value-comparison/${day}.json`),
    { optional: allowMissingHistoricalComparison }
  );
  if (comparisonBuffer === null) {
    if (!allowMissingHistoricalComparison) {
      throw new Error("value_comparison_required_for_current_release");
    }
  } else {
    // A comparison that exists must still satisfy the full integrity contract.
    validateValueComparisonPayload(
      parseJsonBuffer(comparisonBuffer, "value_comparison"),
      day
    );
  }

  // Current/latest releases must carry diagnostics. Historical days may predate
  // those artifacts; when present they are still embedded and mirrored.
  const buildBuffer = await fetchArtifact(
    rawUrl(repo, ref, `data/build-reports/${day}.json`),
    { optional: !requireDiagnostics }
  );
  if (requireDiagnostics && buildBuffer === null) {
    throw new Error("runtime_build_report_required_for_current_release");
  }
  if (buildBuffer) {
    const build = parseJsonBuffer(buildBuffer, "build_report");
    const buildDay = String(build?.dayKey || build?.date || "").slice(0, 10);
    if (buildDay && buildDay !== day) throw new Error("build_report_day_mismatch");
  }

  const alertsBuffer = await fetchArtifact(
    rawUrl(repo, ref, `data/system-health/${day}.json`),
    { optional: !requireDiagnostics }
  );
  if (requireDiagnostics && alertsBuffer === null) {
    throw new Error("runtime_authoritative_alert_required_for_current_release");
  }
  if (alertsBuffer) {
    const alerts = parseJsonBuffer(alertsBuffer, "system_health_alerts");
    if (String(alerts?.dayKey || "") !== day) {
      throw new Error("system_health_alert_day_mismatch");
    }
  }

  // These inputs are part of the SAME commit-pinned staged public release.
  // Do not mirror independently into mutable root-level diagnostic files.
  const coverageBuffer = await fetchArtifact(
    rawUrl(repo, ref, `data/coverage-readiness/${day}.json`),
    { optional: !requireDiagnostics }
  );
  if (requireDiagnostics && coverageBuffer === null) {
    throw new Error("runtime_coverage_required_for_current_release");
  }
  if (coverageBuffer !== null) {
    validateRuntimeCoverageFoundationArtifact(coverageBuffer, { kind: "coverage", day });
  }
  const foundationBuffer = await fetchArtifact(
    rawUrl(repo, ref, `data/foundation-integrity/${day}.json`),
    { optional: !requireDiagnostics }
  );
  if (requireDiagnostics && foundationBuffer === null) {
    throw new Error("runtime_foundation_required_for_current_release");
  }
  if (foundationBuffer !== null) {
    validateRuntimeCoverageFoundationArtifact(foundationBuffer, { kind: "foundation", day });
  }

  const staged = [
    ["coverage-readiness.json", coverageBuffer],
    ["foundation-integrity.json", foundationBuffer],
    ["value-comparison.json", comparisonBuffer],
    ["build-report.json", buildBuffer],
    ["system-health-alerts.json", alertsBuffer]
  ].filter(([, buffer]) => buffer !== null);

  await Promise.all(staged.map(([name, buffer]) => (
    fsp.writeFile(path.join(runtimeDir, name), buffer)
  )));
  stats.filesDownloaded += staged.length;
  stats.bytesDownloaded += staged.reduce((sum, [, buffer]) => sum + buffer.length, 0);

  return {
    comparisonBuffer,
    buildBuffer,
    alertsBuffer,
    comparisonPresent: comparisonBuffer !== null,
    buildReportPresent: Boolean(buildBuffer),
    systemHealthPresent: Boolean(alertsBuffer),
    coverageReadinessPresent: Boolean(coverageBuffer),
    foundationIntegrityPresent: Boolean(foundationBuffer)
  };
}

async function mirrorRuntimeReleaseArtifacts({ day, artifacts, stats, promoteLatestAlerts }) {
  const writes = [
    [resolveDataPath("value-comparison", `${day}.json`), artifacts.comparisonBuffer],
    [resolveDataPath("build-reports", `${day}.json`), artifacts.buildBuffer],
    [resolveDataPath("system-health", `${day}.json`), artifacts.alertsBuffer]
  ].filter(([, buffer]) => buffer !== null);

  await Promise.all(writes.map(([target, buffer]) => writeFileAtomic(target, buffer)));
  stats.extraFilesWritten += writes.length;

  if (promoteLatestAlerts && artifacts.alertsBuffer) {
    await writeFileAtomic(resolveDataPath("system-health", "latest.json"), artifacts.alertsBuffer);
    stats.extraFilesWritten += 1;
  }
}

async function syncValueComparison({
  repo,
  ref,
  day,
  stats
}) {
  const repoPath =
    `data/value-comparison/${day}.json`;

  const buffer =
    await fetchBuffer(
      rawUrl(repo, ref, repoPath)
    );

  const payload =
    validateValueComparisonPayload(
      parseJsonBuffer(
        buffer,
        "value_comparison"
      ),
      day
    );

  const target =
    resolveDataPath(
      "value-comparison",
      `${day}.json`
    );

  const runtimeDayRoot =
    resolveDataPath(
      "deploy-snapshots",
      day
    );

  const runtimeTarget =
    resolveDataPath(
      "deploy-snapshots",
      day,
      "runtime",
      "value-comparison.json"
    );

  let runtimeReleaseWritten = false;
  const publication = await beginPublication(resolveDataPath(), {
    day, ref, mode: "settlement"
  });
  await waitForPublicationReadersToDrain(resolveDataPath());

  // Preserve snapshot identity and issue a separate immutable settlement revision.
  // The old pointer is not switched until both legacy mirrors have been updated.
  // A failure deliberately leaves the publication marker in HOLD.
  const settlementOrder = await inspectSettlementOrder({dataRoot:resolveDataPath(),day,ref,repo,comparisonBytes:buffer});
  if (settlementOrder)
    await rejectSettlementOrder(resolveDataPath(), publication, settlementOrder);
  const settlementRevision = await prepareSettlementRevision({
    dataRoot: resolveDataPath(), day, settlementRef: ref, comparisonBytes: buffer
  });
  // A standalone comparison without an existing snapshot has no stable
  // snapshot identity to bind. Leave it to full snapshot publication.
  if (!settlementRevision && !fs.existsSync(runtimeDayRoot))
    await rejectSettlementOrder(resolveDataPath(), publication, "settlement_order_legacy_witness_required");
  if (!settlementRevision) {
    // Preflight witness inputs before either mutable mirror is written.
    const activeManifest = JSON.parse(await fsp.readFile(path.join(runtimeDayRoot,"manifest.json"),"utf8"));
    const state = JSON.parse(await fsp.readFile(resolveDataPath("deploy-snapshots","runtime-sync-state.json"),"utf8"));
    const binding = publicationWitnessBinding({day,ref,manifest:activeManifest,activeManifest,state});
    if (!validateDeploySnapshotManifest(activeManifest,day).ok || binding.rejection || !binding.previousRef)
      await rejectSettlementOrder(resolveDataPath(), publication, "settlement_order_legacy_witness_required");
  }

  // readValueComparisonArtifact() prefers the embedded runtime release.
  // A settlement-only sync must update that copy before the generic
  // mirror or a stale embedded comparison would continue to win.
  await revalidateRuntimeOwnerBeforeMutation(resolveDataPath(), publication, repo, ref);
  if (fs.existsSync(runtimeDayRoot)) {
    await writeFileAtomic(
      runtimeTarget,
      buffer
    );

    stats.extraFilesWritten += 1;
    runtimeReleaseWritten = true;
  }

  await writeFileAtomic(
    target,
    buffer
  );

  stats.extraFilesWritten += 1;
  if (settlementRevision) {
    await activateSettlementRevision(resolveDataPath(), settlementRevision);
  } else {
    await persistLegacySettlementWitness({dataRoot:resolveDataPath(),day,ref,bytes:buffer});
  }
  await finishPublication(resolveDataPath(), publication);

  return {
    present: true,
    runtimeReleaseWritten,
    comparisonSha256:
      canonicalBufferSha256(buffer),
    generatedAt:
      payload.generatedAt || null
  };
}


async function syncMultiOdds({ repo, ref, day, stats }) {
  const results = [];
  for (let offset = 0; offset <= MULTI_ODDS_DAYS_FORWARD; offset += 1) {
    const targetDay = shiftDay(day, offset);
    const repoPath = `data/multi-odds/${targetDay}.json`;
    try {
      const buffer = await fetchBuffer(rawUrl(repo, ref, repoPath), { optional: true });
      if (buffer === null) continue;
      parseJsonBuffer(buffer, `multi_odds_${targetDay}`);
      await writeFileAtomic(resolveDataPath("multi-odds", `${targetDay}.json`), buffer);
      stats.extraFilesWritten += 1;
      results.push(targetDay);
    } catch (error) {
      log("multi-odds optional sync failed", targetDay, error?.message || error);
    }
  }
  return results;
}

export async function syncDeploySnapshotFromGithub(dayKey = athensDayKey(), options = {}) {
  const startedAt = Date.now();
  const day = String(dayKey || "").slice(0, 10);
  if (!DAY_RE.test(day)) throw new Error("snapshot_day_invalid");

  const repo = String(options.repo || DEFAULT_REPO);
  const ref = await resolveImmutableGithubRef(options.ref || DEFAULT_REF, repo);
  await assertRuntimeOccurrencePublicationAdmission(repo, ref);
  await assertRuntimeOwnerPublicationAuthorization(repo, ref);
  const rawBase = `data/deploy-snapshots/${day}`;
  const stageRoot = resolveDataPath(".snapshot-sync", `${day}-${ref}-${process.pid}-${Date.now()}`);
  const stageDayDir = path.join(stageRoot, "deploy-snapshots", day);
  const targetDayDir = resolveDataPath("deploy-snapshots", day);
  const backupDir = resolveDataPath("deploy-snapshots", `.backup-${day}-${process.pid}-${randomUUID()}`);
  const stats = {
    filesDownloaded: 0,
    filesReused: 0,
    bytesDownloaded: 0,
    extraFilesWritten: 0
  };

  await ensureEmptyDir(stageDayDir);

  try {
    const manifestBuffer = await fetchBuffer(rawUrl(repo, ref, `${rawBase}/manifest.json`));
    const manifest = parseJsonBuffer(manifestBuffer, "manifest");
    const manifestValidation = validateDeploySnapshotManifest(manifest, day);
    if (!manifestValidation.ok) {
      throw new Error(`manifest_contract_failed:${manifestValidation.errors.join(",")}`);
    }

    await fsp.writeFile(path.join(stageDayDir, "manifest.json"), manifestBuffer);
    stats.filesDownloaded += 1;
    stats.bytesDownloaded += manifestBuffer.length;

    const coreFiles = expectedCoreFiles(manifest);
    const tasks = [];

    for (const name of coreFiles.required.filter(name => name !== "manifest.json")) {
      const expectedSha = manifest.fileHashes?.[name] || null;
      tasks.push(() => copyOrDownload({
        sourcePath: path.join(targetDayDir, name),
        destinationPath: path.join(stageDayDir, name),
        url: rawUrl(repo, ref, `${rawBase}/${name}`),
        sha256: expectedSha,
        bytes: null,
        stats
      }));
    }

    for (const name of coreFiles.optional) {
      tasks.push(() => copyOrDownload({
        sourcePath: "",
        destinationPath: path.join(stageDayDir, name),
        url: rawUrl(repo, ref, `${rawBase}/${name}`),
        sha256: null,
        bytes: null,
        stats,
        optional: true
      }));
    }

    for (const row of manifest.details) {
      tasks.push(() => copyOrDownload({
        sourcePath: path.join(targetDayDir, "details", row.file),
        destinationPath: path.join(stageDayDir, "details", row.file),
        url: rawUrl(repo, ref, `${rawBase}/details/${row.file}`),
        sha256: row.sha256 || null,
        bytes: Number(row.bytes),
        stats
      }));
    }

    await runPool(tasks);
    const validation = await validateStagedRelease(stageDayDir, manifest);

    // Read and bind latest.json before any served directory is promoted. The
    // current/latest day has a stricter diagnostics contract than history.
    const latestBuffer = await fetchBuffer(
      rawUrl(repo, ref, "data/deploy-snapshots/latest.json"),
      { optional: true }
    );
    let latest = null;
    let latestPromoted = false;
    if (latestBuffer) {
      latest = parseJsonBuffer(latestBuffer, "latest");
      if (
        String(latest?.date || "") === day &&
        String(latest?.hash || "").toLowerCase() !== String(manifest.hash).toLowerCase()
      ) {
        throw new Error("latest_manifest_hash_mismatch");
      }
    }
    const promoteLatest = Boolean(latestBuffer && String(latest?.date || "") === day);

    const runtimeArtifacts = await stageRuntimeReleaseArtifacts({
      repo,
      ref,
      day,
      stageDayDir,
      stats,
      requireDiagnostics: promoteLatest,
      allowMissingHistoricalComparison:
        isHistoricalSnapshotComparisonOptional(day, latest)
    });

    // Do not silently discard or overwrite a previous unpinned comparison.
    // In that case a separate owner decision is required before publication.
    if (
      !runtimeArtifacts.comparisonPresent &&
      (
        fs.existsSync(resolveDataPath("value-comparison", `${day}.json`)) ||
        fs.existsSync(path.join(targetDayDir, "runtime", "value-comparison.json"))
      )
    ) {
      throw new Error("historical_comparison_existing_mirror_requires_review");
    }

    // Exclusive, durable fail-closed marker precedes every live data mutation.
    // On any error after this point it deliberately remains for operator review.
    // Capture a fully verified, immutable *additional* generation before any live mutation.
    // Legacy endpoints still use the existing publication guard; this pointer
    // is not yet the serving authority until reader migration is qualified.
    const immutableGeneration = await prepareImmutableGeneration({
      dataRoot: resolveDataPath(), day, ref, manifestHash: manifest.hash, sourceDir: stageDayDir
    });
    const publication = await beginPublication(resolveDataPath(), {
      day, ref, manifestHash: manifest.hash, mode: "snapshot"
    });
    await waitForPublicationReadersToDrain(resolveDataPath());
    const orderRejection = await inspectPublicationOrder({
      dataRoot: resolveDataPath(), targetDayDir, day, promoteLatest, manifest
    });
    if (orderRejection) {
      // Proven stale requests have not touched live files. Invalid evidence
      // retains the guard for recovery; do not silently repair it.
      if (orderRejection === "publication_order_latest_day_regression" ||
          orderRejection === "publication_order_manifest_regression_or_conflict")
        await finishPublication(resolveDataPath(), publication);
      throw new Error(orderRejection);
    }
    const ancestryRejection = await inspectPublicationAncestry({
      dataRoot: resolveDataPath(), targetDayDir, day, repo, ref, manifest
    });
    if (ancestryRejection) {
      // These requests have performed no live writes. Keep corrupt evidence
      // fail-closed, but do not strand the publication guard on a remote outage.
      if (["publication_order_ancestry_unavailable", "publication_order_ancestry_unproven",
           "publication_order_legacy_witness_required"].includes(ancestryRejection))
        await finishPublication(resolveDataPath(), publication);
      throw new Error(ancestryRejection);
    }
    const settlementOrder = await inspectSettlementOrder({
      dataRoot:resolveDataPath(),day,ref,repo,
      comparisonBytes:runtimeArtifacts.comparisonBuffer ?? undefined
    });
    if (settlementOrder)
      await rejectSettlementOrder(resolveDataPath(), publication, settlementOrder);
    await revalidateRuntimeOwnerBeforeMutation(resolveDataPath(), publication, repo, ref);
    await promoteDirectory(stageDayDir, targetDayDir, backupDir);

    await mirrorRuntimeReleaseArtifacts({
      day,
      artifacts: runtimeArtifacts,
      stats,
      promoteLatestAlerts: promoteLatest
    });
    // Historical snapshots must never overwrite odds for newer operational
    // days. Only the commit-pinned latest release may refresh rolling odds.
    const multiOddsDays = shouldSyncRollingOddsForRelease(promoteLatest)
      ? await syncMultiOdds({ repo, ref, day, stats })
      : [];

    if (promoteLatest) {
      await writeFileAtomic(resolveDataPath("deploy-snapshots", "latest.json"), latestBuffer);
      latestPromoted = true;
    }

    await updateRuntimeSyncState({ day, ref, manifest, latestPromoted, stats });
    // Activate only after all legacy publication writes and their witness.
    // An error here deliberately retains the existing publication HOLD marker.
    await activateImmutableGeneration(resolveDataPath(), immutableGeneration);
    // Legacy receipts remain historical evidence. Once a verified pointer
    // exists it is authoritative; never delete the prior receipt on migration.
    // Remove the safety marker only after all publication writes succeed.
    await finishPublication(resolveDataPath(), publication);

    const summary = {
      ok: true,
      schema: "ai-matchlab.snapshot-sync-result.v2",
      dayKey: day,
      repo,
      ref,
      manifestHash: manifest.hash,
      manifestVersion: manifest.version || null,
      latestPromoted,
      comparisonPresent: runtimeArtifacts.comparisonPresent,
      diagnostics: {
        buildReportPresent: runtimeArtifacts.buildReportPresent,
        systemHealthPresent: runtimeArtifacts.systemHealthPresent,
        coverageReadinessPresent: runtimeArtifacts.coverageReadinessPresent,
        foundationIntegrityPresent: runtimeArtifacts.foundationIntegrityPresent,
        latestSystemHealthPromoted: latestPromoted
      },
      multiOddsDays,
      validation,
      ...stats,
      tookMs: Date.now() - startedAt
    };
    log("completed", JSON.stringify(summary));
    return summary;
  } finally {
    await fsp.rm(stageRoot, { recursive: true, force: true }).catch(() => {});
  }
}

export async function syncValueComparisonFromGithub(
  dayKey = athensDayKey(),
  options = {}
) {
  const day =
    String(dayKey || "").slice(0, 10);

  if (!DAY_RE.test(day)) {
    throw new Error("snapshot_day_invalid");
  }

  const repo =
    String(options.repo || DEFAULT_REPO);

  const ref =
    await resolveImmutableGithubRef(
      options.ref || DEFAULT_REF,
      repo
    );

  await assertRuntimeOccurrencePublicationAdmission(repo, ref);
  await assertRuntimeOwnerPublicationAuthorization(repo, ref);

  const stats = {
    extraFilesWritten: 0
  };

  const result =
    await syncValueComparison({
      repo,
      ref,
      day,
      stats
    });

  return {
    ok: true,
    schema:
      "ai-matchlab.value-comparison-sync-result.v1",
    dayKey: day,
    repo,
    ref,
    valueComparisonPresent:
      result.present,
    valueComparisonWritten:
      result.present,
    runtimeReleaseWritten:
      result.runtimeReleaseWritten,
    comparisonSha256:
      result.comparisonSha256,
    comparisonGeneratedAt:
      result.generatedAt,
    ...stats
  };
}


function parseCliArgs(argv) {
  const args = {
    day: "",
    ref: "",
    comparisonOnly: false
  };

  for (const token of argv) {
    if (token.startsWith("--day=")) {
      args.day = token.slice(6);
    } else if (token.startsWith("--ref=")) {
      args.ref = token.slice(6);
    } else if (token === "--comparison-only") {
      args.comparisonOnly = true;
    } else if (!token.startsWith("--") && !args.day) {
      args.day = token;
    }
  }

  return args;
}

const entryUrl =
  process.argv[1]
    ? pathToFileURL(process.argv[1]).href
    : null;

if (entryUrl === import.meta.url) {
  const args =
    parseCliArgs(process.argv.slice(2));

  const runner =
    args.comparisonOnly
      ? syncValueComparisonFromGithub
      : syncDeploySnapshotFromGithub;

  runner(
    args.day || athensDayKey(),
    {
      ref:
        args.ref || DEFAULT_REF
    }
  )
    .then(result => {
      process.stdout.write(
        `${JSON.stringify(result)}\n`
      );
    })
    .catch(error => {
      process.stderr.write(
        `[snapshot-sync] fatal ${String(error?.stack || error)}\n`
      );

      process.stdout.write(
        `${JSON.stringify({
          ok: false,
          error: String(error?.message || error)
        })}\n`
      );

      process.exitCode = 1;
    });
}

