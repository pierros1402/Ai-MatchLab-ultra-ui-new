import test from "node:test";
import assert from "node:assert/strict";
import {assertCanonicalMergeInput} from "./run-fixture-acquisition-chunk.js";
const fixture=()=>({dayKey:"2026-12-04",leagueSlug:"eng.1",fixtures:[{canonicalId:"a",providerIds:{espn:"123"},status:"PRE"}]});
test("canonical acquisition accepts unchanged merge input",()=>assert.doesNotThrow(()=>assertCanonicalMergeInput(fixture(),fixture())));
for(const [name,mutate] of [
 ["provider binding",x=>x.fixtures[0].providerIds.flashscore="abcdefgh"],
 ["verified final",x=>{x.fixtures[0].status="FT";x.fixtures[0].scoreHome=2;x.fixtures[0].scoreAway=1;}],
 ["membership addition",x=>x.fixtures.push({canonicalId:"b"})],
 ["membership removal",x=>x.fixtures.pop()],
 ["metadata change",x=>x.updatedAt="2026-12-04T12:00:00Z"]
])test("canonical acquisition refuses stale merge after "+name,()=>{
 const expected=fixture(),actual=fixture();mutate(actual);
 assert.throws(()=>assertCanonicalMergeInput(actual,expected),/canonical_acquisition_merge_input_drift/);
});
