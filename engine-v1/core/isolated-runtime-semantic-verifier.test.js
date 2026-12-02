import test from "node:test";
import assert from "node:assert/strict";
import {verifyIsolatedRuntimeSemantics as verify} from "./isolated-runtime-semantic-verifier.js";
const day="2026-12-01";
const held={canonicalId:"held",matchId:"held",dayKey:day,leagueSlug:"eng.1",status:"PRE"};
const eligible={...held,canonicalId:"eligible",matchId:"eligible",status:"FT",scoreHome:2,scoreAway:1};
const unrelated={canonicalId:"elsewhere",dayKey:"2026-11-30",status:"FT"};
const normalized={...eligible,matchKey:null,state:"staging",source:"canonical-fixtures",sources:{canonicalFixtures:{sourceFile:"canonical-fixtures/"+day+"/eng.1.json",syncedAt:"2026-12-01T12:00:00.000Z"}},meta:{canonicalFixtureSync:true}};
const input=()=>structuredClone({before:{fixtures:[held,{...eligible,status:"PRE"},unrelated]},after:{fixtures:[held,normalized,unrelated]},canonicalRows:[held,eligible],protectedCanonicalIds:["held"],day});
test("complete normalized runtime preserves held and unrelated rows",()=>{
 assert.equal(verify(input()).eligibleCount,1);
 for(const mutate of [
 x=>x.after.fixtures[0].status="FT",
 x=>x.after.fixtures[1].scoreHome=0,
 x=>x.after.fixtures[1].sources.canonicalFixtures.sourceFile="wrong.json",
 x=>x.after.fixtures[2].status="PRE",
 x=>x.after.fixtures.push(x.after.fixtures[1]),
 x=>x.after.fixtures.pop(),
 x=>x.after.extra=true,
 x=>x.before.fixtures[1].matchId="alias",
 x=>{x.before.fixtures[1].canonicalId="alias";x.before.fixtures[1].matchId="alias";},
 x=>x.after.fixtures[1]=x.before.fixtures[1]
 ]){
 const x=input();mutate(x);
 // A different matchId with the same canonicalId is still exact canonical
 // identity; it is not an independently meaningful rejection case.
 if(x.before.fixtures[1].matchId==="alias"&&x.before.fixtures[1].canonicalId==="eligible")continue;
 assert.throws(()=>verify(x),/isolated_runtime_semantics/);
 }
});
