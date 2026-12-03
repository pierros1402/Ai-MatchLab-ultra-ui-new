import test from "node:test";
import assert from "node:assert/strict";
import {planDailyPublicationMembership,verifyDailyPublicationMembership,selectDailySettlementPreview} from "./daily-publication-membership-plan.js";
import {computeDeploySnapshotManifestHash,canonicalBufferSha256} from "./deploy-snapshot-release-contract.js";
import {buildExactProviderConflictReport} from "./exact-provider-conflict-report.js";
const day="2026-12-03";
const row=(cid,native)=>({canonicalId:cid,matchId:cid,dayKey:day,leagueSlug:"eng.1",homeTeam:"Home "+cid,awayTeam:"Away "+cid,kickoffUtc:day+"T15:00:00Z",providerIds:{flashscore:native},providerTeamIds:{flashscore:{home:"h"+cid,away:"a"+cid}}});
const a=row("cid_a","aaa"),b=row("cid_b","bbb"),c=row("cid_c","ccc");
const bytes=x=>Buffer.from(JSON.stringify(x)+"\n");
function input(current=[a,b],prior=[a,b]){
 const baseline=new Map([["fixtures.json",bytes({ok:true,date:day,count:prior.length,fixtures:prior})],["value.json",bytes({ok:true,date:day,count:1,picks:[{matchId:"cid_b"}]})]]);
 const details=prior.map(r=>{const file=r.canonicalId+".json",b=bytes({basic:{canonicalId:r.canonicalId}});baseline.set("details/"+file,b);return {file,bytes:b.length,sha256:canonicalBufferSha256(b)};});
 const manifest={ok:true,date:day,version:"deploy-snapshot-v2",counts:{fixtures:prior.length,details:details.length},details,fileHashes:Object.fromEntries([...baseline].filter(([n])=>!n.startsWith("details/")).map(([n,b])=>[n,canonicalBufferSha256(b)]))};
 manifest.hash=computeDeploySnapshotManifestHash(manifest);baseline.set("manifest.json",bytes(manifest));
 const report=buildExactProviderConflictReport({dayKey:day,errors:[{canonicalId:"cid_a",error:"independent_provider_observation_conflict",providerFixtureId:"aaa"}],writeRequested:true,candidateWriteCount:0,writesApplied:0});
 return {day,canonicalRows:structuredClone(current),baseline,report};
}
test("exact publication membership parity grants no authority and independently replays",()=>{
 const i=input(),p=planDailyPublicationMembership(i);
 assert.equal(p.status,"PUBLICATION_MEMBERSHIP_PARITY_VERIFIED");
 assert.deepEqual(p.matched,["cid_a","cid_b"]);assert.deepEqual(p.protectedCanonicalIds,["cid_a"]);
 assert(Object.values(p.authority).every(x=>x===false));
 assert.deepEqual(verifyDailyPublicationMembership({plan:p,...i}),p);
 const bad=structuredClone(p);bad.authority.publication=true;
 assert.throws(()=>verifyDailyPublicationMembership({plan:bad,...i}),/semantic_replay_mismatch/);
});
test("new and missing canonical membership stays held without dropping frozen picks",()=>{
 const p=planDailyPublicationMembership(input([a,c]));
 assert.equal(p.status,"PUBLICATION_MEMBERSHIP_HOLD");assert.deepEqual(p.newHeld,["cid_c"]);assert.deepEqual(p.missingHeld,["cid_b"]);
 assert(p.blockers.some(x=>x.code==="MISSING_FROZEN_SELECTION_FIXTURE"));
 assert(p.blockers.some(x=>x.code==="NEW_FIXTURE_ADMISSION_REQUIRED"));
});
test("provider alias collision and identity drift cannot qualify membership",()=>{
 const i=input([a,{...c,providerIds:{flashscore:"bbb"}}]);assert(planDailyPublicationMembership(i).blockers.some(x=>x.code==="CROSS_POPULATION_ALIAS_COLLISION"));
 const j=input();j.canonicalRows[1].homeTeam="Other";
 assert(planDailyPublicationMembership(j).blockers.some(x=>x.code==="EXACT_IDENTITY_DRIFT"));
 assert.throws(()=>planDailyPublicationMembership(input([a,a])),/duplicate_canonical_id/);
 assert.throws(()=>planDailyPublicationMembership(input([a,{...b,providerIds:{flashscore:"aaa"}}])),/provider_alias_collision|ambiguous_protected_alias/);
});
test("tampered baseline bytes or undeclared inventory denied",()=>{
 const i=input();i.baseline.set("value.json",bytes({ok:true,date:day,count:0,picks:[]}));
 assert.throws(()=>planDailyPublicationMembership(i),/baseline_hash/);
 const j=input();j.baseline.set("unlisted.json",bytes({}));assert.throws(()=>planDailyPublicationMembership(j),/baseline_inventory/);
 const k=input();k.baseline.set("details/cid_a.json",bytes({basic:{canonicalId:"cid_b"}}));assert.throws(()=>planDailyPublicationMembership(k),/baseline_detail/);
});
test("rehashed plan cannot substitute membership or frozen bytes",()=>{
 const i=input(),p=planDailyPublicationMembership(i);p.matched.pop();
 assert.throws(()=>verifyDailyPublicationMembership({plan:p,...i}),/semantic_replay_mismatch/);
 const j=input([a,b,c]);assert.throws(()=>verifyDailyPublicationMembership({plan:planDailyPublicationMembership(input()),...j}),/semantic_replay_mismatch/);
});

test("only exact replayed membership enables the diagnostic settlement lane",()=>{
 const i=input(),p=planDailyPublicationMembership(i);
 assert.equal(selectDailySettlementPreview({plan:p,...i}),true);
 assert.equal(selectDailySettlementPreview({plan:null}),false);
 const j=input([a,c]),q=planDailyPublicationMembership(j);
 assert.equal(selectDailySettlementPreview({plan:q,...j}),false);
 const forged=structuredClone(q);forged.status="PUBLICATION_MEMBERSHIP_PARITY_VERIFIED";
 assert.throws(()=>selectDailySettlementPreview({plan:forged,...j}),/semantic_replay_mismatch/);
 assert.throws(()=>selectDailySettlementPreview({plan:p,...j}),/semantic_replay_mismatch/);
});
