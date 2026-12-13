import test from "node:test";
import assert from "node:assert/strict";
import {observePublishedFixtureRekeys} from "./published-fixture-rekey-evidence.mjs";
const dayKey="2026-12-13";
const fixture=(canonicalId,extra={})=>({canonicalId,dayKey,leagueSlug:"test.1",kickoffUtc:dayKey+"T12:00:00Z",providerIds:{flashscore:"match-1"},providerTeamIds:{flashscore:{home:"team-1",away:"team-2"}},...extra});
const old=fixture("old");
const next=fixture("new",{canonicalAliases:["old"],providerIds:{flashscore:"match-1",espn:"match-2"}});
const check=(publishedFixtures,currentFixtures)=>observePublishedFixtureRekeys({dayKey,publishedFixtures,currentFixtures});
test("exact provider-backed rekey is observed without authorizing removal",()=>{
 const result=check([old],[next]);
 assert.deepEqual(result.matches,[{oldId:"old",newId:"new",sharedProviders:["flashscore"]}]);
 assert.deepEqual(result.unresolved,[]);
 assert.equal(result.removalAuthorized,false);
 assert.equal(result.publicationAuthorized,false);
});
test("conflicting or incomplete rekey evidence stays unresolved",()=>{
 for(const altered of [
 {...next,canonicalAliases:[]},
 {...next,dayKey:"2026-12-14"},
 {...next,leagueSlug:"other.1"},
 {...next,kickoffUtc:dayKey+"T13:00:00Z"},
 {...next,providerIds:{flashscore:"different"}},
 {...next,providerTeamIds:{}},
 {...next,providerTeamIds:{flashscore:{home:"team-2",away:"team-1"}}},
 {...next,hasConflict:true},
 {...next,reconcileMeta:{disagreement:true}}
 ]){
  const result=check([old],[altered]);
  assert.deepEqual(result.matches,[]);
  assert.deepEqual(result.unresolved,["old"]);
  assert.equal(result.removalAuthorized,false);
 }
});
test("ambiguous targets, duplicated provider IDs and published survivors do not qualify as rekeys",()=>{
 for(const [prior,current] of [
 [[old],[next,{...next,canonicalId:"another"}]],
 [[old],[next,{...next,canonicalId:"another",canonicalAliases:[]}]],
 [[old,next],[next]]
 ]){
  assert.deepEqual(check(prior,current).matches,[]);
 }
});
test("conflicting global club IDs and duplicate primary identities are rejected",()=>{
 assert.deepEqual(check([{...old,homeGlobalClubId:"club-a"}],[{...next,homeGlobalClubId:"club-b"}]).matches,[]);
 assert.throws(()=>check([old,old],[next]),/invalid_or_duplicate/);
 assert.throws(()=>check([old],[next,next]),/invalid_or_duplicate/);
});
test("unchanged identity needs no rekey",()=>{
 assert.deepEqual(check([old],[old]).matches,[]);
 assert.deepEqual(check([old],[old]).unresolved,[]);
});
