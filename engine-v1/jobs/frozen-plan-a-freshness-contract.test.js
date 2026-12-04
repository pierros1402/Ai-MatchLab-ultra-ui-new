import test from "node:test";
import assert from "node:assert/strict";

import {
  snapshotValueFreshnessTime
} from "./verify-artifact-freshness-day.js";

test("frozen Plan A snapshot freshness follows snapshot publication time", () => {
  const at = snapshotValueFreshnessTime({
    snapshotValue: {
      immutable: true,
      planId: "plan-a",
      outputMode: "plan-a-observation",
      publicationAuthority: "frozen_plan_a_observation",
      updatedAt: "2026-08-15T07:00:00.000Z"
    },
    manifest: {
      generatedAt: "2026-08-15T17:07:21.842Z",
      valueGate: {
        valueArtifactAt: "2026-08-15T17:07:21.838Z"
      }
    }
  });

  assert.equal(
    at,
    Date.parse("2026-08-15T17:07:21.842Z")
  );
});

test("mutable snapshot freshness still follows the mutable Value timestamp", () => {
  const at = snapshotValueFreshnessTime({
    snapshotValue: {
      publicationAuthority: "current_value_artifact",
      updatedAt: "2026-08-15T09:00:00.000Z"
    },
    manifest: {
      generatedAt: "2026-08-15T17:00:00.000Z",
      valueGate: {
        valueArtifactAt: "2026-08-15T16:59:59.000Z"
      }
    }
  });

  assert.equal(
    at,
    Date.parse("2026-08-15T09:00:00.000Z")
  );
});

import { evaluateFrozenValuePublicationMembership } from "../core/frozen-value-publication-membership.js";

function expandedPublicationInput() {
  const dayKey="2026-12-04";
  const universe=ids=>({count:ids.length,hash:"test-"+ids.join("-"),canonicalIds:ids});
  return {
    dayKey,currentUniverse:universe(["a","b","c"]),frozenUniverse:universe(["a","b"]),
    snapshotFixtures:["a","b","c"].map(canonicalId=>({canonicalId})),
    publishedPlan:{date:dayKey,planId:"plan-a",outputMode:"plan-a-observation",immutable:true,publicationAuthority:"frozen_plan_a_observation",count:1,picks:[{canonicalId:"a"}]},
    plans:[{picks:[{canonicalId:"b"}]}],
    manifest:{ok:true,date:dayKey,source:"local_canonical_export",canonicalFixtureCount:3,fixtureJsonCount:3,detailsMissingForFixtures:[],
      publicationUniverse:{mode:"intraday_status_only",currentFixtureCount:3,publishedFixtureCount:3,deferredFixtureCount:0,deferredFixtureIds:[],authoritativelyRemovedFixtureCount:0,authoritativelyRemovedFixtureIds:[],legacyPrunedFixtureCount:0,legacyPrunedFixtureIds:[]},
      counts:{fixtures:3,details:3,detailsMatchedToFixtures:3,detailsMissingForFixtures:0},
      valueGate:{fixtures:3,ok:true,frozenIdentityBound:true,frozenReleaseSafe:true,orphanPickCount:0,missingMatchIdPickCount:0,dayBound:true,canonicalSourceBound:true}}
  };
}
test("full-current publication remains valid after status-only refresh without changing frozen observations",()=>{
  const input=expandedPublicationInput();
  input.manifest.publicationUniverse.mode="full_current_universe";
  assert.equal(evaluateFrozenValuePublicationMembership(input).ok,true);
  input.manifest.publicationUniverse.mode="intraday_status_only";
  const before=structuredClone(input);
  const result=evaluateFrozenValuePublicationMembership(input);
  assert.equal(result.ok,true);
  assert.equal(result.evidenceSource,"expanded_status_only_exact_current_and_frozen_membership");
  assert.deepEqual(result.publishedOutsideFrozenFixtureIds,["c"]);
  assert.deepEqual(input,before);
});
test("expanded status-only preservation rejects missing frozen identity, partial publication and invalid frozen plan",()=>{
  for(const mutate of [
    x=>{x.frozenUniverse.canonicalIds=["a","z"];},
    x=>{x.currentUniverse.canonicalIds.push("d");x.currentUniverse.count++;},
    x=>{x.publishedPlan.immutable=false;},
    x=>{x.manifest.valueGate.frozenIdentityBound=false;},
    x=>{x.manifest.publicationUniverse.legacyPrunedFixtureIds=["z"];},
    x=>{x.plans[0].picks=[{canonicalId:"missing"}];}
  ]){
    const input=expandedPublicationInput();mutate(input);
    assert.equal(evaluateFrozenValuePublicationMembership(input).ok,false);
  }
});
test("expanded status-only preservation rejects collapse of two frozen identities onto one published row",()=>{
  const input=expandedPublicationInput();
  input.frozenUniverse.canonicalIds=["old-a","old-b"];
  input.snapshotFixtures[0].canonicalAliases=["old-a","old-b"];
  assert.equal(evaluateFrozenValuePublicationMembership(input).ok,false);
});
