/**
 * canonical-match-registry.js
 *
 * Bidirectional map: providerKey ↔ canonicalId, per day.
 *
 * Stored at: data/canonical-registry/{dayKey}.json
 *
 * Structure:
 * {
 *   "cid_bra2_fortaleza_sport_20260629": {
 *     "canonicalId": "cid_bra2_fortaleza_sport_20260629",
 *     "leagueSlug": "bra.2",
 *     "homeTeam": "Fortaleza",
 *     "awayTeam": "Sport",
 *     "kickoffUtc": "2026-06-28T21:30Z",
 *     "dayKey": "2026-06-29",
 *     "providers": {
 *       "espn": "401873971",
 *       "flashscore": "abc123"
 *     },
 *     "firstSeenAt": "2026-06-28T23:34:29Z",
 *     "updatedAt": "2026-06-29T06:00:00Z"
 *   },
 *   ...
 * }
 *
 * The registry is the single place that knows "ESPN 401873971 = Flashscore abc123 = cid_bra2_..."
 * Every other layer (details, odds, value) keys on canonicalId only.
 */

import fs from "fs";
import crypto from "node:crypto";
import path from "path";
import { resolveDataPath, ensureDir } from "./data-root.js";
import { createRecoveryBindingJournal } from "./recovery-binding-journal.js";

function registryPath(dayKey) {
  return resolveDataPath("canonical-registry", `${dayKey}.json`);
}

// Strict recovery reads must never interpret corrupted bytes as an empty store.
export function parseRecoveryRegistry(text, dayKey) {
  const registry = JSON.parse(text);
  if (!registry || typeof registry !== "object" || Array.isArray(registry)) {
    throw Error("coverage_registry_invalid_root");
  }
  for (const [id, entry] of Object.entries(registry)) {
    if (!entry || entry.canonicalId !== id || entry.dayKey !== dayKey ||
        typeof entry.leagueSlug !== "string" || !entry.leagueSlug ||
        !entry.providers || typeof entry.providers !== "object" || Array.isArray(entry.providers) ||
        Object.values(entry.providers).some(value => typeof value !== "string" || !value || value !== value.trim())) {
      throw Error("coverage_registry_invalid_entry:" + id);
    }
  }
  return registry;
}

function readRecoveryRegistry(dayKey) {
  let text;
  try {
    text = fs.readFileSync(registryPath(dayKey), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
  return parseRecoveryRegistry(text, dayKey);
}

export function getRecoveryRegistryEntries(dayKey) {
  return Object.values(readRecoveryRegistry(dayKey));
}

function readRegistry(dayKey) {
  const file = registryPath(dayKey);
  try {
    if (!fs.existsSync(file)) return {};
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return {};
  }
}

function writeRegistry(dayKey, data) {
  const dir = resolveDataPath("canonical-registry");
  ensureDir(dir);
  fs.writeFileSync(registryPath(dayKey), JSON.stringify(data, null, 2), "utf8");
}

/**
 * Register a match in the registry.
 * Safe to call multiple times — merges provider entries, never overwrites existing canonicalId.
 *
 * @param {string} dayKey
 * @param {object} opts
 * @param {string} opts.canonicalId
 * @param {string} opts.leagueSlug
 * @param {string} opts.homeTeam
 * @param {string} opts.awayTeam
 * @param {string} opts.kickoffUtc
 * @param {string} opts.source       provider name ("espn", "flashscore", …)
 * @param {string} opts.sourceId     provider-specific match ID
 * @returns {object} the registry entry
 */
export function registerMatch(dayKey, { canonicalId, leagueSlug, homeTeam, awayTeam, kickoffUtc, source, sourceId }, { strictRecovery = false } = {}) {
  if (!canonicalId || !dayKey) return null;

  return createRecoveryBindingJournal().withWriteAdmission(dayKey,()=>{
  const registry = strictRecovery ? readRecoveryRegistry(dayKey) : readRegistry(dayKey);
  if (strictRecovery) {
    if (!source || !sourceId) throw Error("coverage_registry_missing_provider_identity");
    for (const entry of Object.values(registry)) {
      const bound = entry.providers?.[source];
      if (entry.canonicalId === canonicalId
        ? entry.leagueSlug !== leagueSlug || (bound != null && bound !== sourceId)
        : bound === sourceId) throw Error("coverage_registry_identity_conflict");
    }
  }
  const now = new Date().toISOString();

  const existing = registry[canonicalId];
  if (existing) {
    // Merge provider entry only
    if (source && sourceId) {
      existing.providers = existing.providers || {};
      existing.providers[source] = String(sourceId);
    }
    existing.updatedAt = now;
    registry[canonicalId] = existing;
  } else {
    registry[canonicalId] = {
      canonicalId,
      leagueSlug,
      homeTeam,
      awayTeam,
      kickoffUtc,
      dayKey,
      providers: source && sourceId ? { [source]: String(sourceId) } : {},
      firstSeenAt: now,
      updatedAt: now
    };
  }

  if (strictRecovery) {
    const file = registryPath(dayKey);
    ensureDir(path.dirname(file));
    const temp = file + ".recovery-" + process.pid + "-" + Date.now() + ".tmp";
    try {
      fs.writeFileSync(temp, JSON.stringify(registry, null, 2), {encoding:"utf8",flag:"wx"});
      fs.renameSync(temp, file);
    } finally { fs.rmSync(temp,{force:true}); }
  } else writeRegistry(dayKey, registry);
  return registry[canonicalId];
  });
}

/**
 * Look up canonical ID by provider source + sourceId.
 * Returns null if not found.
 */
export function lookupBySourceId(dayKey, source, sourceId) {
  const registry = readRegistry(dayKey);
  const sid = String(sourceId || "");
  for (const entry of Object.values(registry)) {
    if (entry.providers?.[source] === sid) return entry.canonicalId;
  }
  return null;
}

/**
 * Look up a registry entry by canonicalId.
 */
export function lookupById(dayKey, canonicalId) {
  const registry = readRegistry(dayKey);
  return registry[canonicalId] || null;
}

/**
 * Return all entries for a day.
 */
export function getAllForDay(dayKey) {
  return Object.values(readRegistry(dayKey));
}

/**
 * Return all canonical IDs that have a given provider registered.
 */
export function getByProvider(dayKey, source) {
  return Object.values(readRegistry(dayKey))
    .filter(e => e.providers?.[source] != null);
}

export function recoveryProviderBindings(row) {
  const values = new Map();
  const put = (provider, id) => {
    if (typeof provider !== "string" || !provider || typeof id !== "string" || !id || id.trim() !== id) return false;
    if (values.has(provider) && values.get(provider) !== id) return false;
    values.set(provider, id);
    return true;
  };
  if (!put(row?.source, row?.sourceId)) return null;
  if (row.sourceMatchId && row.sourceMatchId !== row.sourceId) return null;
  for (const [provider,id] of Object.entries(row.providerIds || {})) if (!put(provider,id)) return null;
  for (const [provider,entry] of Object.entries(row.sources || {})) if (entry?.sourceId && !put(provider,entry.sourceId)) return null;
  return values;
}

// Batch all supplemental provider namespaces into one strict registry replacement.
export function planRecoveryRegistryBatch(dayKey, rows, registry) {
  registry=structuredClone(registry);
  for(const row of rows){
    const bindings=recoveryProviderBindings(row);
    if(row.dayKey!==dayKey||!row.canonicalId||!row.leagueSlug||!bindings||!bindings.has("espn")||!bindings.has("flashscore"))throw Error("coverage_registry_batch_identity_invalid");
    for(const [provider,id] of bindings){
      if(typeof id!=="string"||!id||id.trim()!==id)throw Error("coverage_registry_batch_identity_invalid");
      for(const entry of Object.values(registry)){
        const bound=entry.providers?.[provider];
        if(entry.canonicalId===row.canonicalId?entry.leagueSlug!==row.leagueSlug||(bound!=null&&bound!==id):bound===id)throw Error("coverage_registry_identity_conflict");
      }
    }
    const now=new Date().toISOString();
    const entry=registry[row.canonicalId]||{canonicalId:row.canonicalId,dayKey,leagueSlug:row.leagueSlug,homeTeam:row.homeTeam,awayTeam:row.awayTeam,kickoffUtc:row.kickoffUtc,providers:{},firstSeenAt:now};
    registry[row.canonicalId]={...entry,providers:{...entry.providers,...Object.fromEntries(bindings)},updatedAt:now};
  }
  return registry;
}

export function registerRecoveryBindingBatch(dayKey, rows) {
  if(!rows.length)return;
  return createRecoveryBindingJournal().withWriteAdmission(dayKey,()=>{
  const registry=planRecoveryRegistryBatch(dayKey,rows,readRecoveryRegistry(dayKey));
  const file=registryPath(dayKey);ensureDir(path.dirname(file));
  const temp=file+".binding-"+crypto.randomUUID()+".tmp";
  try {fs.writeFileSync(temp,JSON.stringify(registry,null,2),{encoding:"utf8",flag:"wx"});fs.renameSync(temp,file);}
  finally {fs.rmSync(temp,{force:true});}
  });
}
