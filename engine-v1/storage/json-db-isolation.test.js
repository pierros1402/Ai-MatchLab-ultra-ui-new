import test from "node:test";
import assert from "node:assert/strict";
import {planIsolatedRuntimeSync} from "./json-db.js";
const row=(id,home,away,key=id)=>({canonicalId:id,matchId:id,matchKey:key,homeTeam:home,awayTeam:away,kickoffUtc:"2026-12-01T12:00:00Z",dayKey:"2026-12-01",providerIds:{flashscore:id},source:"flashscore",status:"PRE"});
const blocked=row("blocked","Alpha FC","Beta FC"),open=row("open","Gamma FC","Delta FC");
test("runtime preflight holds protected rows and simulates unrelated changes without mutating input",()=>{
 const db=[structuredClone(blocked),structuredClone(open)],before=JSON.stringify(db);
 const result=planIsolatedRuntimeSync(db,[blocked,{...open,status:"FT"}],["blocked"]);
 assert.equal(result.planned,1);assert.equal(result.held,1);assert.equal(result.protectedRuntimeRows,1);
 assert.equal(JSON.stringify(db),before);assert.equal(result.authority.runtimeWrite,false);
});
test("runtime preflight rejects exact and fuzzy target collisions",()=>{
 for(const bad of [{...open,matchKey:"blocked"},{...open,providerIds:{flashscore:"blocked"}},{...open,homeTeam:"Alpha FC",awayTeam:"Beta FC"}]){
  assert.throws(()=>planIsolatedRuntimeSync([blocked,open],[blocked,bad],["blocked"]),/exact_provider_runtime_isolation:/);
 }
});
test("runtime preflight freezes legacy fuzzy alias and refuses missing canonical baseline",()=>{
 const legacy={...blocked,canonicalId:"legacy",matchId:"legacy",matchKey:"legacy",providerIds:{}};
 assert.throws(()=>planIsolatedRuntimeSync([legacy],[blocked,{...open,homeTeam:"Alpha FC",awayTeam:"Beta FC"}],["blocked"]),/protected_identity_collision|protected_runtime_target/);
 assert.throws(()=>planIsolatedRuntimeSync([], [open],["blocked"]),/missing_protected_canonical/);
});

test("higher priority matchKey cannot mask a protected fuzzy collision in either row order",()=>{
 const bad={...open,homeTeam:blocked.homeTeam,awayTeam:blocked.awayTeam};
 for(const existing of [[blocked,open],[open,blocked],[]])
  assert.throws(()=>planIsolatedRuntimeSync(existing,[blocked,bad],["blocked"]),/protected_identity_collision/);
});
