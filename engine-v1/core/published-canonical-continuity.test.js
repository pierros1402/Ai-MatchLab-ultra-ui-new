import test from "node:test";
import { mergeCanonicalWithRuntimeOverlay } from "./day-fixture-universe.js";
import { resolveIntradayPublishedUniverse } from "./intraday-publication-universe.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import { retainPublishedCanonicalIds } from "./published-canonical-continuity.js";

const source = JSON.parse(fs.readFileSync(new URL("./fixtures/published-canonical-continuity-20261129.json", import.meta.url)));
const day = "2026-11-29";
const clone = value => structuredClone(value);

test("real 29 November Orenburg and Krylya rows retain published IDs with current FT truth", () => {
  const before = JSON.stringify(source);
  const result = retainPublishedCanonicalIds(source.current, source.published, day);
  assert.equal(result.length, 2);
  for (const [i, row] of result.entries()) {
    assert.equal(row.canonicalId, source.current[i].canonicalAliases[0]);
    assert.equal(row.matchId, row.canonicalId);
    assert.ok(row.canonicalAliases.includes(source.current[i].canonicalId));
    assert.equal(row.status, "FT");
    assert.equal(row.scoreHome, source.current[i].scoreHome);
    assert.equal(row.scoreAway, source.current[i].scoreAway);
    assert.deepEqual(row.providerIds, source.current[i].providerIds);
  }
  assert.equal(JSON.stringify(source), before);
  assert.deepEqual(retainPublishedCanonicalIds(result, source.published, day), result);
});

const corruptions = {
  "missing explicit alias": (r) => { r.canonicalAliases = []; },
  "different event": (r) => { r.providerIds.flashscore = "other"; },
  "wrong proof event": (r) => { r.providerTeamIdentityEvidence.flashscore.providerFixtureId = "other"; },
  "wrong ordered alias": (r) => { r.providerTeamIdentityEvidence.flashscore.existingAliasCanonicalId = "other"; },
  "unverified sides": (r) => { r.providerTeamIdentityEvidence.flashscore.exactSides = false; },
  "missing native side": (r) => { delete r.providerTeamIds.flashscore.home; },
  "different kickoff": (r) => { r.kickoffUtc = "2026-11-29T11:00Z"; },
  "different league": (r) => { r.leagueSlug = "rus.2"; },
  "different day": (r) => { r.dayKey = "2026-11-28"; },
  "conflict": (r) => { r.hasConflict = true; },
  "contradictory native sides": (r, p) => { p.providerTeamIds = {flashscore:{home:"other"}}; },
  "terminal score conflict": (r, p) => { p.status = "FT"; p.scoreHome = 99; },
  "known club conflict": (r, p) => { r.homeGlobalClubId = "one"; p.homeGlobalClubId = "two"; }
};
for (const [name, mutate] of Object.entries(corruptions)) {
  test(`continuity rejects ${name}`, () => {
    const r = clone(source.current[0]);
    const p = clone(source.published.find(row => row.canonicalId === r.canonicalAliases[0]));
    mutate(r, p);
    assert.equal(retainPublishedCanonicalIds([r], [p], day)[0].canonicalId, r.canonicalId);
  });
}
test("ambiguous owners and duplicate published IDs cannot authorize continuity", () => {
  const r = source.current[0];
  const p = source.published.find(row => row.canonicalId === r.canonicalAliases[0]);
  assert.equal(retainPublishedCanonicalIds([r, {...r, canonicalId:"cid_other"}], [p], day)[0], r);
  assert.equal(retainPublishedCanonicalIds([r], [p, p], day)[0], r);
});
test("publication never rescues a missing canonical member or creates extra rows", () => {
  assert.deepEqual(retainPublishedCanonicalIds([], source.published, day), []);
  assert.deepEqual(retainPublishedCanonicalIds(source.current, [], day), source.current);
});

test("managed identity decisions take precedence over publication continuity", () => {
  const r = source.current[0];
  const resolver = {resolveFixtureId: () => ({ok:true, status:"RESOLVED", sourceRole:"suppressed_lineage_alias"})};
  assert.equal(retainPublishedCanonicalIds([r], source.published, day, resolver)[0], r);
});

test("shared canonical/runtime projection satisfies the unchanged publication lock for both real aliases", () => {
  const stable = retainPublishedCanonicalIds(source.current, source.published, day);
  const merged = mergeCanonicalWithRuntimeOverlay(stable, source.current, day);
  const lock = resolveIntradayPublishedUniverse({
    publishedFixtures: source.published,
    currentFixtures: merged.fixtures,
    publishedDetailIds: source.published.map(row => row.canonicalId)
  });
  assert.equal(lock.ok, true);
  assert.deepEqual(lock.missingCurrentFixtureIds, []);
  assert.deepEqual(lock.authoritativelyRemovedFixtureIds, []);
  assert.equal(lock.allowedFixtureCount, 2);
  for (const row of merged.fixtures) assert.equal(row.status, "FT");
});

const dec12 = JSON.parse(fs.readFileSync(new URL("./fixtures/published-canonical-continuity-20261212.json", import.meta.url)));
test("five exact December 12 native aliases preserve published membership without a fabricated backfill receipt",()=>{
 const before=JSON.stringify(dec12);
 const result=retainPublishedCanonicalIds(dec12.current,dec12.published,dec12.dayKey);
 assert.equal(result.length,5);
 for(let i=0;i<5;i++){
  assert.equal(result[i].canonicalId,dec12.published[i].canonicalId);
  assert.deepEqual(result[i].providerIds,dec12.current[i].providerIds);
  assert.equal(result[i].status,dec12.current[i].status);
  assert.equal(result[i].scoreHome,dec12.current[i].scoreHome);
 }
 const lock=resolveIntradayPublishedUniverse({publishedFixtures:dec12.published,currentFixtures:result,publishedDetailIds:dec12.published.map(r=>r.canonicalId)});
 assert.equal(lock.ok,true);assert.equal(lock.allowedFixtureCount,5);assert.deepEqual(lock.authoritativelyRemovedFixtureIds,[]);
 assert.equal(JSON.stringify(dec12),before);
});
for(const [name,mutate] of Object.entries({
 "absent alias":r=>{r.canonicalAliases=[];},
 "wrong native event":r=>{r.providerIds.flashscore="other";},
 "missing old native side":(r,p)=>{delete p.providerTeamIds.flashscore.home;},
 "reversed native sides":r=>{const x=r.providerTeamIds.flashscore;[x.home,x.away]=[x.away,x.home];},
 "invalid explicit proof":r=>{r.providerTeamIdentityEvidence={flashscore:{exactSides:false}};},
 "conflict":r=>{r.hasConflict=true;},
 "wrong kickoff":r=>{r.kickoffUtc="2026-12-12T10:00:00Z";}
})){
 test("December 12 exact continuity rejects "+name,()=>{
  const r=clone(dec12.current[0]),p=clone(dec12.published[0]);mutate(r,p);
  assert.equal(retainPublishedCanonicalIds([r],[p],dec12.dayKey)[0].canonicalId,r.canonicalId);
 });
}
test("December 12 duplicate provider events or absent current rows cannot preserve publication",()=>{
 const r=dec12.current[0],p=dec12.published[0];
 assert.equal(retainPublishedCanonicalIds([r,{...r,canonicalId:"cid_other",canonicalAliases:[]}],[p],dec12.dayKey)[0].canonicalId,r.canonicalId);
 const lock=resolveIntradayPublishedUniverse({publishedFixtures:[p],currentFixtures:retainPublishedCanonicalIds([], [p],dec12.dayKey),publishedDetailIds:[p.canonicalId]});
 assert.equal(lock.ok,false);assert.equal(lock.reason,"published_fixture_missing_from_current_universe");
});
