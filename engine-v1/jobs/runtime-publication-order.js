import fs from 'node:fs/promises';
import path from 'node:path';

const validDay = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10) === v;
const validHash = v => typeof v === 'string' && /^[a-f0-9]{64}$/i.test(v);
const validManifest = (v,day) => v && v.date === day && validHash(v.hash) && typeof v.generatedAt === 'string' && Number.isFinite(Date.parse(v.generatedAt));

// Ordering is a conservative safety guard, not a proof of Git ancestry.
export function publicationOrderRejection({day,promoteLatest,activeLatest,activeManifest,manifest}) {
  if (!validDay(day) || !validManifest(manifest,day)) return 'publication_order_invalid_incoming';
  if (promoteLatest && activeLatest !== undefined) {
    if (!validDay(activeLatest?.date) || !validHash(activeLatest?.hash)) return 'publication_order_invalid_active_day';
    if (activeLatest.date > day) return 'publication_order_latest_day_regression';
    if (activeLatest.date === day && (!activeManifest || activeLatest.hash.toLowerCase() !== String(activeManifest.hash).toLowerCase())) return 'publication_order_active_pointer_unbound';
  }
  if (activeManifest !== undefined) {
    if (!validManifest(activeManifest,day)) return 'publication_order_invalid_manifest_evidence';
    const old = Date.parse(activeManifest.generatedAt), next = Date.parse(manifest.generatedAt);
    if (next < old || (next === old && activeManifest.hash.toLowerCase() !== manifest.hash.toLowerCase())) return 'publication_order_manifest_regression_or_conflict';
  }
  return null;
}

async function readOptional(file) {
  try { return JSON.parse(await fs.readFile(file,'utf8')); }
  catch (error) { if (error?.code === 'ENOENT') return undefined; throw error; }
}

// Call only under the exclusive publication guard, after readers drain.
export async function inspectPublicationOrder({dataRoot,targetDayDir,day,promoteLatest,manifest}) {
  const activeLatest = promoteLatest ? await readOptional(path.join(dataRoot,'deploy-snapshots','latest.json')) : undefined;
  const activeManifest = await readOptional(path.join(targetDayDir,'manifest.json'));
  if (activeManifest === undefined) {
    try { await fs.lstat(targetDayDir); return 'publication_order_missing_active_manifest'; }
    catch (error) { if (error?.code !== 'ENOENT') throw error; }
  }
  return publicationOrderRejection({day,promoteLatest,activeLatest,activeManifest,manifest});
}

export function isProvenOrderingConflict(reason) {
  return reason === 'publication_order_latest_day_regression' || reason === 'publication_order_manifest_regression_or_conflict';
}
