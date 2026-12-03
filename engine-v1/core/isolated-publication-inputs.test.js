import test from "node:test";
import assert from "node:assert/strict";
import {getProductionIdentityResolver} from "./production-identity-resolver-runtime.js";
import {buildIsolatedPublicationIdentityOverlay,isolatedPublicationDisplayRows} from "./isolated-publication-inputs.js";

test("isolated publication adapter resolves reviewed real production retained and suppressed identities",()=>{
 const resolver=getProductionIdentityResolver(),overlay=buildIsolatedPublicationIdentityOverlay(resolver);
 const ids=resolver.listManagedFixtureIds();
 assert.ok(ids.length>0);
 let retained=0,suppressed=0;
 for(const id of ids){
  const expected=resolver.resolveFixtureId(id);
  const actual=overlay.resolveEvidenceFixtureId(id,{allowUnmanaged:true});
  assert.equal(actual.ok,true);
  assert.equal(actual.managed,true);
  assert.equal(actual.resolvedFixtureId,expected.resolvedFixtureId);
  assert.equal(actual.changed,id!==expected.resolvedFixtureId);
  assert.equal(actual.productionMutationAuthorized,false);
  if(actual.changed)suppressed++;else retained++;
 }
 assert.ok(retained>0&&suppressed>0);
 const unknown="__isolated_publication_test_unmanaged__";
 assert.equal(resolver.isManagedFixtureId(unknown),false);
 assert.equal(overlay.resolveEvidenceFixtureId(unknown).ok,false);
 assert.deepEqual(overlay.resolveEvidenceFixtureId(unknown,{allowUnmanaged:true}),
  {ok:true,managed:false,changed:false,sourceFixtureId:unknown,resolvedFixtureId:unknown});
 assert.throws(()=>buildIsolatedPublicationIdentityOverlay({}),/resolver_contract_unavailable/);
 const broken=buildIsolatedPublicationIdentityOverlay({isManagedFixtureId:()=>true,resolveFixtureId:()=>({ok:false})});
 assert.throws(()=>broken.resolveEvidenceFixtureId("managed"),/managed_identity_unresolved/);
});
test("display inputs contain only verified eligible metadata and reject malformed partition",()=>{
 const providerRound={verified:true,roundNumber:7};
 const universe={fixtures:[{canonicalId:"held",providerRound},{canonicalId:"eligible",providerRound},{canonicalId:"unverified",providerRound:{verified:false}}],
  exactProviderIsolation:{status:"DOWNSTREAM_ISOLATED_READ_ONLY",heldCanonicalIds:["held"],eligibleCanonicalIds:["eligible","unverified"]}};
 assert.deepEqual(isolatedPublicationDisplayRows(universe),{matches:[{canonicalId:"eligible",providerRound}]});
 assert.throws(()=>isolatedPublicationDisplayRows({...universe,exactProviderIsolation:{...universe.exactProviderIsolation,heldCanonicalIds:["eligible"]}}),/partition_invalid/);
});
