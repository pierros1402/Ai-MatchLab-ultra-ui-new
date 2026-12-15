import test from "node:test";
import assert from "node:assert/strict";
import {retainPublishedFixtureIdentity} from "./retain-published-fixture-identity.mjs";
const dayKey="2026-12-13";
const old={canonicalId:"old",matchId:"old",dayKey,leagueSlug:"test.1",kickoffUtc:dayKey+"T12:00:00Z",providerIds:{flashscore:"m1"},providerTeamIds:{flashscore:{home:"h1",away:"a1"}},status:"STATUS_SCHEDULED"};
const next={...old,canonicalId:"new",matchId:"new",canonicalAliases:["old"],providerIds:{flashscore:"m1",espn:"m2"},status:"FT",scoreHome:2,scoreAway:1,venue:"New venue"};
const run=(publishedFixtures,currentFixtures)=>retainPublishedFixtureIdentity({dayKey,publishedFixtures,currentFixtures});
test("preserves published identity and all enriched truth fields",()=>{
 const before=JSON.stringify(next);
 const result=run([old],[next]);
 assert.deepEqual(result.rows,[{...next,canonicalId:"old",matchId:"old",canonicalAliases:["new"]}]);
 assert.equal(result.retained.length,1);
 assert.equal(JSON.stringify(next),before);
 assert.deepEqual(run([old],result.rows).rows,result.rows);
});
test("never guesses from team names or conflicting native identity",()=>{
 for(const row of [{...next,canonicalAliases:[]},{...next,providerIds:{flashscore:"m3"}},{...next,providerTeamIds:{flashscore:{home:"a1",away:"h1"}}},{...next,leagueSlug:"other.1"},{...next,hasConflict:true}]){
  const result=run([old],[row]);
  assert.deepEqual(result.rows,[row]);
  assert.deepEqual(result.unresolved,["old"]);
  assert.equal(result.retained.length,0);
 }
});
test("preserves unrelated additions and ignores an already present primary identity",()=>{
 const addition={...next,canonicalId:"extra",matchId:"extra",canonicalAliases:[],providerIds:{flashscore:"extra"}};
 assert.deepEqual(run([old],[old,addition]).rows,[old,addition]);
 assert.deepEqual(run([old],[next,addition]).rows.map(r=>r.canonicalId),["old","extra"]);
});
test("rejects duplicated primary identities",()=>{
 assert.throws(()=>run([old],[next,next]),/invalid_or_duplicate/);
});
