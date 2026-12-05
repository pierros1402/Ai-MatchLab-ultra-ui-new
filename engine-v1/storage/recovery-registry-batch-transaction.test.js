import test from "node:test";
import assert from "node:assert/strict";
import {planRecoveryRegistryBatch} from "./canonical-match-registry.js";
const dayKey="2026-12-04",leagueSlug="eng.1";
const row=(canonicalId,espn,flashscore)=>({canonicalId,dayKey,leagueSlug,source:"espn",sourceId:espn,providerIds:{flashscore}});
test("registry batch preparation is isolated and includes explicit primary identity",()=>{
 const input={};const output=planRecoveryRegistryBatch(dayKey,[row("a","123","FS123456")],input);
 assert.deepEqual(input,{});assert.deepEqual(output.a.providers,{espn:"123",flashscore:"FS123456"});
});
test("registry batch rejection leaves original input untouched even after first valid row",()=>{
 const input={a:{canonicalId:"a",dayKey,leagueSlug,providers:{espn:"123"}}};
 const before=structuredClone(input);
 assert.throws(()=>planRecoveryRegistryBatch(dayKey,[row("a","123","FS123456"),row("b","456","FS123456")],input),/coverage_registry_identity_conflict/);
 assert.deepEqual(input,before);
});
test("registry batch preparation rejects primary identity replacement",()=>{
 const input={a:{canonicalId:"a",dayKey,leagueSlug,providers:{espn:"123"}}};
 assert.throws(()=>planRecoveryRegistryBatch(dayKey,[row("a","456","FS123456")],input),/coverage_registry_identity_conflict/);
});
