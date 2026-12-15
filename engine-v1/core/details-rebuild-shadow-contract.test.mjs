import test from "node:test";
import assert from "node:assert/strict";
import { assessDetailsRebuildShadow, requiredDetailsInputFamilies, digestDetailsObservationBytes } from "./details-rebuild-shadow-contract.mjs";

const hash = text => digestDetailsObservationBytes(Buffer.from(text));
const fixture = () => ({
  fixtureId: "fixture-1", dayKey: "2026-12-12",
  inputs: Object.fromEntries(requiredDetailsInputFamilies.map(k => [k, hash(k)])),
  outputSha256: hash("output")
});
function check(a,b,classification,reason) {
  const result = assessDetailsRebuildShadow(a,b);
  assert.equal(result.classification,classification);
  if (reason) assert.ok(result.reasons.includes(reason),JSON.stringify(result));
  for (const k of ["reusable","skipAuthorized","publicationAuthorized","runtimeCoverageVerified"]) assert.equal(result[k],false);
  return result;
}
test("exact shadow equality never grants reuse",()=>{
  assert.equal(requiredDetailsInputFamilies.length,12);
  assert.deepEqual(check(fixture(),fixture(),"SHADOW_EQUAL_OBSERVATIONS").reasons,[]);
});
for(const key of requiredDetailsInputFamilies){
  test("changed input forces rebuild: "+key,()=>{
    const b=fixture(); b.inputs[key]=hash("changed:"+key);
    check(fixture(),b,"REBUILD_REQUIRED","changed:"+key);
  });
  test("missing input forces rebuild: "+key,()=>{
    const b=fixture(); delete b.inputs[key];
    check(fixture(),b,"REBUILD_REQUIRED","current_input_set_unqualified");
  });
}
test("extra input rejected",()=>{
  const b=fixture(); b.inputs.extra=hash("extra");
  check(fixture(),b,"REBUILD_REQUIRED","current_input_set_unqualified");
});
test("malformed digest rejected",()=>{
  const b=fixture(); b.inputs.history="invalid";
  check(fixture(),b,"REBUILD_REQUIRED","current_input_set_unqualified");
});
test("output drift forces rebuild",()=>{
  const b=fixture(); b.outputSha256=hash("changed");
  check(fixture(),b,"REBUILD_REQUIRED","output_drift");
});
test("missing output rejected",()=>{
  const b=fixture(); delete b.outputSha256;
  check(fixture(),b,"REBUILD_REQUIRED","current_output_unqualified");
});
test("scope and fixture cannot cross",()=>{
  const b=fixture(); b.fixtureId="fixture-2"; b.dayKey="2026-12-13";
  const result=check(fixture(),b,"REBUILD_REQUIRED","fixture_identity_mismatch");
  assert.ok(result.reasons.includes("day_scope_mismatch"));
});
test("absent observation fails closed",()=>{
  check(null,fixture(),"REBUILD_REQUIRED","missing_observation");
  check(fixture(),null,"REBUILD_REQUIRED","missing_observation");
});
test("exact byte digest rejects non-buffer and distinguishes trailing newline",()=>{
  assert.throws(()=>digestDetailsObservationBytes("abc"),/exact_bytes_required/);
  assert.equal(hash("abc"),"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.notEqual(hash("abc"),hash("abc\n"));
});
