import test from "node:test";
import assert from "node:assert/strict";
import {buildIsolatedDownstreamFixtureView,fixturesForSnapshotDay,resolveDayFixtureRows} from "./day-fixture-universe.js";
const dayKey="2026-12-01";
const a={canonicalId:"a",matchId:"a",dayKey,leagueSlug:"test.1",providerIds:{flashscore:"A"},status:"PRE",scoreHome:null,scoreAway:null};
const b={...a,canonicalId:"b",matchId:"b",providerIds:{flashscore:"B"}};
const request={dayKey,fixtures:[{...a,status:"FT",scoreHome:0,scoreAway:0},{...b,status:"FT",scoreHome:2,scoreAway:1}],publishedFixtures:[a,b],protectedCanonicalIds:["a"]};
test("shared downstream view freezes the entire held published row without dropping membership",()=>{
 const view=buildIsolatedDownstreamFixtureView(request);
 assert.deepEqual(view.fixtures[0],a);
 assert.deepEqual(view.fixtures[1],request.fixtures[1]);
 assert.deepEqual(view.eligibleCanonicalIds,["b"]);
 assert.equal(view.authority.publication,false);
 view.fixtures[0].status="changed";
 assert.equal(a.status,"PRE");
});
test("shared view rejects missing baseline and alias collision",()=>{
 assert.throws(()=>buildIsolatedDownstreamFixtureView({...request,publishedFixtures:[b]}),/missing_held_baseline/);
 assert.throws(()=>buildIsolatedDownstreamFixtureView({...request,fixtures:[a,{...b,providerIds:{flashscore:"A"}}]}),/held_alias_collision/);
});
test("ordinary shared read entrypoints reject explicit isolation instead of silently ignoring it",()=>{
 for(const fn of [fixturesForSnapshotDay,resolveDayFixtureRows])
  assert.throws(()=>fn(dayKey,{exactProviderConflictReport:undefined}),/EXACT_PROVIDER_DOWNSTREAM_VIEW_HOLD/);
});

test("isolated read admission requires an explicit read-only report and rejects bare ID overrides",()=>{
 for(const options of [{exactProviderConflictReport:{}},{exactProviderIsolation:{protectedCanonicalIds:["a"]}},
  {exactProviderConflictReport:null,readOnlyIsolation:true}]){
  assert.throws(()=>fixturesForSnapshotDay(dayKey,options),/EXACT_PROVIDER_DOWNSTREAM_VIEW_HOLD/);
 }
 assert.throws(()=>resolveDayFixtureRows(dayKey,{exactProviderConflictReport:{},readOnlyIsolation:true}),/EXACT_PROVIDER_DOWNSTREAM_VIEW_HOLD/);
});
