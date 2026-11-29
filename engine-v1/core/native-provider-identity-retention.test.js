import test from "node:test";
import assert from "node:assert/strict";
import { dedupeLeagueDayFixtures } from "./fixture-dedup.js";
import { planNativeProviderTeamIdentityBackfill } from "./plan-native-provider-team-identity-backfill.js";
const day="2026-11-29";
function canonical(){return {canonicalId:"cid_eng1_alphaclub_betaclub_20261129",matchId:"cid_eng1_alphaclub_betaclub_20261129",
 source:"espn",sourceId:"123",sourceMatchId:"123",dayKey:day,leagueSlug:"eng.1",kickoffUtc:day+"T15:00Z",
 homeTeam:"Alpha Club",awayTeam:"Beta Club",status:"PRE",providerIds:{espn:"123"},
 providerTeamIds:{espn:{home:"101",away:"202"}}};}
function secondary(){return {...canonical(),source:"flashscore",sourceId:"FS1",sourceMatchId:"FS1",
 providerIds:{flashscore:"FS1"},providerTeamIds:{flashscore:{home:"nativeH",away:"nativeA"}}};}
test("dedupe preserves both exact provider fixture and native-side namespaces",()=>{
 const result=dedupeLeagueDayFixtures([canonical(),secondary()],{slug:"eng.1"}).rows;
 assert.equal(result.length,1);assert.equal(result[0].source,"espn");
 assert.deepEqual(result[0].providerTeamIds,{espn:{home:"101",away:"202"},flashscore:{home:"nativeH",away:"nativeA"}});
 assert.deepEqual(result[0].providerIds,{espn:"123",flashscore:"FS1"});
});
test("native-side and exact provider fixture conflicts remain quarantined after dedupe",()=>{
 for(const other of [
  {...secondary(),providerTeamIds:{espn:{home:"999",away:"202"}}},
  {...secondary(),providerTeamIds:{flashscore:{home:"flipped",away:"nativeA"}}}
 ]){
  const prior={...canonical(),providerIds:{espn:"123",flashscore:"FS1"},providerTeamIds:{...canonical().providerTeamIds,flashscore:{home:"nativeH",away:"nativeA"}}};
  const row=dedupeLeagueDayFixtures([prior,other],{slug:"eng.1"}).rows[0];
  assert.equal(row.providerTeamIdentityConflict,true);assert.equal(row.providerTeamIds,undefined);
 }
 const bad={...secondary(),providerIds:{flashscore:"OTHER"},providerTeamIds:{flashscore:{home:"nativeH",away:"nativeA"}}};
 const prior={...canonical(),providerIds:{espn:"123",flashscore:"FS1"}};
 const row=dedupeLeagueDayFixtures([prior,bad],{slug:"eng.1"}).rows[0];
 assert.equal(row.providerTeamIdentityConflict,true);
});
test("native quarantine is sticky when a later provider repeats otherwise compatible identities",()=>{
 const prior={...canonical(),providerTeamIdentityConflict:true};
 const row=dedupeLeagueDayFixtures([prior,secondary()],{slug:"eng.1"}).rows[0];
 assert.equal(row.providerTeamIdentityConflict,true);assert.equal(row.providerTeamIds,undefined);
});
function evidence(){return {ok:true,dayKey:day,hash:"proof",generatedAt:day+"T07:00Z",
 fixtureIdentitySchema:"ai-matchlab.provider-fixture-identity.v1",fixtures:[{provider:"flashscore",providerFixtureId:"FS1",
 eligibility:"eligible",canonicalSlug:"eng.1",providerCompetitionId:"E",dayKey:day,kickoffUtc:day+"T15:00Z",
 home:{name:"Alpha",providerTeamId:"nativeH"},away:{name:"Beta",providerTeamId:"nativeA"}}]};}
test("existing exact fixture binding and ordered explicit canonical alias restore native sides without name inference",()=>{
 const c={...canonical(),providerIds:{espn:"123",flashscore:"FS1"},canonicalAliases:["cid_eng1_alpha_beta_20261129"]};
 const plan=planNativeProviderTeamIdentityBackfill({discovery:evidence(),canonicalFixtures:[c]});
 assert.equal(plan.changes.length,1);assert.deepEqual(plan.fixtures[0].providerTeamIds.flashscore,{home:"nativeH",away:"nativeA"});
 for(const k of ["status","canonicalId","homeTeam","awayTeam","kickoffUtc"])assert.equal(plan.fixtures[0][k],c[k]);
 assert.deepEqual(plan.fixtures[0].providerIds,c.providerIds);
});
test("wrong, reversed or absent ordered aliases and wrong event/day never authorize restoration",()=>{
 const c={...canonical(),providerIds:{espn:"123",flashscore:"FS1"}};
 for(const alias of [undefined,["cid_eng1_beta_alpha_20261129"],["cid_eng1_unrelated_beta_20261129"]]){
  const p=planNativeProviderTeamIdentityBackfill({discovery:evidence(),canonicalFixtures:[{...c,canonicalAliases:alias}]});
  assert.equal(p.changes.length,0);
 }
 const d=evidence();d.fixtures[0].providerFixtureId="OTHER";
 assert.equal(planNativeProviderTeamIdentityBackfill({discovery:d,canonicalFixtures:[{...c,canonicalAliases:["cid_eng1_alpha_beta_20261129"]}]}).changes.length,0);
 d.fixtures[0].providerFixtureId="FS1";d.fixtures[0].dayKey="2026-11-30";
 assert.equal(planNativeProviderTeamIdentityBackfill({discovery:d,canonicalFixtures:[{...c,canonicalAliases:["cid_eng1_alpha_beta_20261129"]}]}).changes.length,0);
});
