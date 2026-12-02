import {createHash} from "node:crypto";
import {isDeepStrictEqual as equal} from "node:util";
import {verifyRetrospectiveAdmission} from "./isolated-retrospective-admission.js";
const fail=r=>{throw Error("retrospective_materializer:"+r);};
const sha=b=>createHash("sha256").update(b).digest("hex");
const digest=x=>sha(Buffer.from(JSON.stringify(x)));
const authority=()=>({productionWrite:false,publication:false,settlement:false});

// Non-executable evidence schema: never emit ordinary verified-final artifacts
// or modify canonical/runtime status fields until the native writer contracts
// have been explicitly integrated and verified.
export function materializeRetrospectivePreview({plan,input}){
 verifyRetrospectiveAdmission(plan,input);
 const byId=new Map(plan.admitted.map(r=>[r.canonicalId,r]));
 const rows=input.rows.map(row=>{
  const final=byId.get(row.canonicalId);
  return {canonicalId:row.canonicalId,originalRowSha256:digest(row),row:structuredClone(row),
   proposedFinal:final?{status:"FT",scoreHome:final.scoreHome,scoreAway:final.scoreAway,
    provider:"flashscore",providerFixtureId:final.providerFixtureId,observedAt:final.observedAt,
    observationKind:"retrospective_provider_response",rawSha256:plan.rawSha256}:null};
 });
 const finals=plan.admitted.map(final=>({schema:"ai-matchlab.retrospective-final-preview.v1",
  dayKey:input.day,...structuredClone(final),rawSha256:plan.rawSha256,reportSha256:plan.reportSha256,
  verifiedFinalTruth:false,authority:authority()}));
 const preserved=[...input.existingFinals].sort(([a],[b])=>a.localeCompare(b)).map(([canonicalId,bytes])=>{
  if(!Buffer.isBuffer(bytes))fail("invalid_existing_bytes");
  return {canonicalId,bytes:bytes.length,sha256:sha(bytes)};
 });
 const manifest={schema:"ai-matchlab.retrospective-materialization-preview.v1",dayKey:input.day,
  planSha256:digest(plan),canonicalRowsSha256:plan.canonicalRowsSha256,rawSha256:plan.rawSha256,
  reportSha256:plan.reportSha256,rowsSha256:digest(rows),finalsSha256:digest(finals),
  preservedSha256:digest(preserved),canonicalCount:rows.length,proposedFinalCount:finals.length,
  heldCount:plan.held.length,existingCount:plan.existing.length,authority:authority(),fullOperationalCoverage:false};
 return {manifest,rows,finals,preserved};
}
export function verifyRetrospectivePreview({preview,plan,input,expectedManifestSha256}){
 if(!preview||digest(preview.manifest)!==expectedManifestSha256)fail("manifest_digest");
 const expected=materializeRetrospectivePreview({plan,input});
 if(!equal(preview,expected))fail("semantic_replay_mismatch");
 return {status:"RETROSPECTIVE_MATERIALIZATION_PREVIEW_VERIFIED",manifestSha256:expectedManifestSha256,
  proposedFinalCount:expected.finals.length,canonicalCount:expected.rows.length,
  authority:authority(),fullOperationalCoverage:false};
}
