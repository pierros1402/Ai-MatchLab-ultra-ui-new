import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {recoverIntradayDiscoveryDay} from './recover-intraday-discovery-day.js';
import {buildActiveCompetitionCompleteness} from '../system-health/active-competition-completeness-policy.js';
const day='2026-11-30';
const now=()=>new Date('2026-11-30T08:00:00Z');
function setup(t) {
  const dataRoot=fs.mkdtempSync(path.join(os.tmpdir(),'aiml-discovery-'));
  t.after(()=>fs.rmSync(dataRoot,{recursive:true,force:true}));
  const file=path.join(dataRoot,'competition-discovery',day+'.json');
  const feed={ok:true,rows:[{matchId:'native01',home:'Home',away:'Away',country:'England',
    leagueName:'Premier League',leaguePath:'/football/england/premier-league/',kickoffUtc:day+'T18:00:00Z'}],
    attempts:[-1,0,1].map(offset=>({offset,ok:true}))};
  const fetchFixtures=async ({offsets})=>{assert.deepEqual(offsets,[-1,0,1]);return feed;};
  return {dataRoot,file,feed,options:{dataRoot,now,fetchFixtures}};
}
test('missing discovery is recovered before coverage and cannot manufacture canonical coverage',async t=>{
  const f=setup(t);
  assert.equal((await recoverIntradayDiscoveryDay(day,f.options)).changed,true);
  const artifact=JSON.parse(fs.readFileSync(f.file));
  assert.equal(artifact.dayKey,day);
  assert.equal(artifact.competitions.reduce((n,row)=>n+row.targetDayFixtureCount,0),1);
  const coverage=buildActiveCompetitionCompleteness({dayKey:day,discovery:artifact});
  assert.equal(coverage.proven,false);
  assert.equal(coverage.blockingIssues.some(x=>x.reason==='provider_discovery_missing'),false);
  assert.deepEqual(fs.readdirSync(f.dataRoot),['competition-discovery']);
  const before=fs.readFileSync(f.file);
  assert.equal((await recoverIntradayDiscoveryDay(day,{...f.options,fetchFixtures:()=>{throw Error('must not refetch');}})).changed,false);
  assert.deepEqual(fs.readFileSync(f.file),before);
});
for(const mode of ['failed','partial','duplicate','no-attempts','malformed']) {
  test(`cannot certify ${mode} feed or replace retained evidence`,async t=>{
    const f=setup(t);
    fs.mkdirSync(path.dirname(f.file),{recursive:true});fs.writeFileSync(f.file,'{broken');
    if(mode==='failed')f.feed.ok=false;
    if(mode==='partial')f.feed.attempts[0].ok=false;
    if(mode==='duplicate')f.feed.attempts[0].offset=0;
    if(mode==='no-attempts')delete f.feed.attempts;
    const result=await recoverIntradayDiscoveryDay(day,{...f.options,fetchFixtures:async()=>mode==='malformed'?null:f.feed});
    assert.equal(result.reason,'complete_provider_feed_required');
    assert.equal(fs.readFileSync(f.file,'utf8'),'{broken');
    assert.equal(fs.readdirSync(path.dirname(f.file)).length,1);
  });
}
test('historical day and rollover cannot acquire live evidence under a wrong day',async t=>{
  const f=setup(t);
  assert.equal((await recoverIntradayDiscoveryDay('2026-11-29',{...f.options,fetchFixtures:()=>{throw Error('forbidden');}})).changed,false);
  let calls=0;
  assert.equal((await recoverIntradayDiscoveryDay(day,{...f.options,now:()=>++calls===1?now():new Date('2026-12-01T08:00Z')})).reason,'discovery_day_rolled_over');
  assert.equal(fs.existsSync(f.file),false);
  await assert.rejects(recoverIntradayDiscoveryDay('2026-02-30',f.options),/discovery_invalid_day/);
});
test('Intraday recovers discovery before readiness and commits only the exact evidence day',()=>{
  const source=fs.readFileSync(new URL('./run-intraday-snapshot-refresh.js',import.meta.url),'utf8');
  assert.ok(source.indexOf('await recoverIntradayDiscoveryDay(safeDayKey)')<source.indexOf('const coverageReadiness = refreshIntradayCoverageReadiness'));
  const workflow=fs.readFileSync(new URL('../../.github/workflows/intraday-deploy-snapshot-refresh.yml',import.meta.url),'utf8');
  assert.equal((workflow.match(/test ! -f "data\/competition-discovery\/\$\{DAY_KEY\}.json"/g)||[]).length,2);
  for(const line of workflow.split('\n').filter(l=>l.includes('--allow="^(data/competition-discovery/'))) {
    const pattern=line.match(/--allow="([^"]+)"/)[1].replaceAll('${DAY_KEY}',day);
    const allow=new RegExp(pattern);
    assert.equal(allow.test('data/competition-discovery/'+day+'.json'),true);
    assert.equal(allow.test('data/competition-discovery/2026-11-29.json'),false);
    assert.equal(allow.test('data/provider-competition-registry/flashscore.json'),false);
  }
});
