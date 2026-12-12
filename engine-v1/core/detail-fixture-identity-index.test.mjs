import test from "node:test";
import assert from "node:assert/strict";
import {createDetailFixtureIdentityIndex} from "./detail-fixture-identity-index.mjs";
const row=(canonicalId,matchId,extra={})=>({canonicalId,matchId,...extra});
const detail=canonicalId=>({basic:{canonicalId}});
test("canonical identity wins even when another provider alias collides",()=>{
 const a=row("cid-a","provider-a"),b=row("cid-b","cid-a");
 for(const rows of [[a,b],[b,a]]){
  const index=createDetailFixtureIdentityIndex(rows);
  assert.equal(index.primaryCount,2);
  assert.equal(index.ambiguousAliasCount,1);
  assert.equal(index.resolve("cid-a",detail("cid-a")),a);
  assert.equal(index.resolve("cid-b",detail("cid-b")),b);
  assert.throws(()=>index.resolve("cid-a",{}),/ambiguous_legacy/);
 }
});
test("duplicate primary identity is rejected regardless of order",()=>{
 for(const rows of [[row("a","x"),row("a","y")],[row("a","y"),row("a","x")],[row("","a"),row("a","b")]]) assert.throws(()=>createDetailFixtureIdentityIndex(rows),/duplicate_primary/);
});
test("filename and canonical payload must agree",()=>{
 const index=createDetailFixtureIdentityIndex([row("a","x"),row("b","y")]);
 assert.throws(()=>index.resolve("a",detail("b")),/filename_canonical_mismatch/);
 assert.throws(()=>index.resolve("c",detail("c")),/canonical_unmatched/);
 assert.throws(()=>index.resolve("x",detail("a")),/filename_canonical_mismatch/);
});
test("legacy fallback requires unique primary and consistent supplied aliases",()=>{
 const a=row("a","x",{sourceMatchId:"source-a"}),b=row("b","y",{providerMatchId:"shared"}),c=row("c","z",{providerMatchId:"shared"});
 const index=createDetailFixtureIdentityIndex([a,b,c]);
 assert.equal(index.resolve("a",{matchId:"x",fixture:{matchId:"source-a"}}),a);
 for(const matchId of ["y","unknown","shared"]) assert.throws(()=>index.resolve("a",{matchId}),/legacy_identity_conflict/);
 assert.throws(()=>index.resolve("x",{}),/primary_unmatched/);
});
test("legacy fixture with no canonical identity remains supported",()=>{
 const a=row(null,"legacy-1");
 const index=createDetailFixtureIdentityIndex([a]);
 assert.equal(index.resolve("legacy-1",{matchId:"legacy-1"}),a);
 assert.throws(()=>index.resolve("legacy-1",detail("legacy-1")),/canonical_unmatched/);
});
test("missing and malformed universe rejected",()=>{
 for(const input of [null,{},[null],[[]],[{}],[row(" "," ")]]) assert.throws(()=>createDetailFixtureIdentityIndex(input));
 assert.throws(()=>createDetailFixtureIdentityIndex([]).resolve("",{}),/missing_detail_identity/);
});
test("generated identities and provider collisions are order independent",()=>{
 for(let i=0;i<120;i++){
  const a=row("canonical-"+i+"-a","provider-"+i,{sourceMatchId:"shared-"+i});
  const b=row("canonical-"+i+"-b","other-"+i,{matchKey:"shared-"+i});
  for(const rows of [[a,b],[b,a]]){
   const index=createDetailFixtureIdentityIndex(rows);
   assert.equal(index.resolve(a.canonicalId,detail(a.canonicalId)),a);
   assert.equal(index.resolve(b.canonicalId,detail(b.canonicalId)),b);
   assert.throws(()=>index.resolve(a.canonicalId,{matchId:"shared-"+i}),/legacy_identity_conflict/);
   assert.throws(()=>index.resolve(a.canonicalId,detail(b.canonicalId)),/filename_canonical_mismatch/);
  }
 }
});
