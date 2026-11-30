import fs from 'node:fs';
import path from 'node:path';
import {athensDayKey} from '../core/daykey.js';
import {resolveDataPath} from '../storage/data-root.js';
import {fetchFlashscoreFixtures} from '../odds/flashscore-fixtures-source.js';
import {discoverProviderCompetitionsDay} from './discover-provider-competitions-day.js';

// Repair missing current-day discovery, never canonical rows or published Value.
// Live offsets cannot reconstruct historical discovery. A partial feed cannot
// certify a complete universe, even when some offsets returned fixtures.
export async function recoverIntradayDiscoveryDay(day, {
  dataRoot = resolveDataPath(), now = () => new Date(),
  fetchFixtures = fetchFlashscoreFixtures
} = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day)) ||
      new Date(day).toISOString().slice(0,10) !== day) throw Error('discovery_invalid_day');
  if (day !== athensDayKey(now())) return {changed:false,reason:'historical_discovery_requires_archived_source'};
  const file = path.join(dataRoot,'competition-discovery',day+'.json');
  try {
    const existing = JSON.parse(fs.readFileSync(file,'utf8'));
    if (existing.ok === true && existing.dayKey === day &&
        existing.schema === 'ai-matchlab.provider-competition-discovery.v1' &&
        Array.isArray(existing.competitions)) return {changed:false,reason:'existing_discovery_retained'};
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  const offsets = [-1,0,1];
  const feed = await fetchFixtures({offsets});
  if (feed?.ok !== true || !Array.isArray(feed.rows) ||
      !Array.isArray(feed.attempts) || feed.attempts.length !== offsets.length ||
      !offsets.every(offset => feed.attempts.filter(a => a.offset === offset && a.ok === true).length === 1)) {
    return {changed:false,reason:'complete_provider_feed_required'};
  }
  // Do not write yesterday's observations under today's identity after rollover.
  if (day !== athensDayKey(now())) return {changed:false,reason:'discovery_day_rolled_over'};
  const result = await discoverProviderCompetitionsDay(day, {
    offsets, write:false, generatedAt:now().toISOString(),
    registryFile:path.join(dataRoot,'provider-competition-registry','flashscore.json'),
    fetchFixtures:async () => feed
  });
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const temp = file + `.tmp-${process.pid}`;
  try {
    fs.writeFileSync(temp,JSON.stringify(result.artifact,null,2)+'\n',{flag:'wx'});
    fs.renameSync(temp,file);
  } finally { fs.rmSync(temp,{force:true}); }
  return {changed:true,reason:'current_day_discovery_recovered'};
}
