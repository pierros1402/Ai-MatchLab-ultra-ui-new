import {createHash} from "node:crypto";
import {isDeepStrictEqual as equal} from "node:util";
import {buildRetrospectiveNativeProjection} from "./isolated-retrospective-native-projection.js";
import {replayHistoricalFeed} from "./isolated-historical-feed-evidence.js";
import {verifyIsolatedRuntimeSemantics} from "./isolated-runtime-semantic-verifier.js";
import {buildVerifiedFinalResult} from "../jobs/export-verified-final-results-day.js";
const fail=r=>{throw Error("retrospective_settlement:"+r);};
const digest=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const authority=()=>({productionWrite:false,publication:false,settlement:false});
const method="flashscore_retrospective_exact_native_identity";

// Deliberately separate from executable final-results storage. Native result
// payloads are nested in a sandbox envelope, not emitted to production paths.
export function buildRetrospectiveSettlement({plan,input,canonicalRows,runtimeBefore,runtimeAfter,generatedAt}){
 if(typeof generatedAt!=="string"||!Number.isFinite(Date.parse(generatedAt))||new Date(generatedAt).toISOString()!==generatedAt||Date.parse(generatedAt)<Date.parse(input.evidence.observedAt))fail("invalid_generation_clock");
 const projection=buildRetrospectiveNativeProjection({plan,input});
 projection.boundary.verifyCandidateRows(canonicalRows);
 const semantics=verifyIsolatedRuntimeSemantics({before:runtimeBefore,after:runtimeAfter,canonicalRows,protectedCanonicalIds:projection.boundary.protectedCanonicalIds,day:input.day});
 const rows=new Map(canonicalRows.map(r=>[r.canonicalId,r]));
 const observations=replayHistoricalFeed(input.evidence,input.day).dayRows;
 const finals=plan.admitted.map(final=>{
  const row=rows.get(final.canonicalId);
  if(input.existingFinals.has(final.canonicalId)||projection.boundary.protectedCanonicalIds.includes(final.canonicalId))fail("protected_final");
  const source=observations.find(o=>o.matchId===final.providerFixtureId);
  if(!source||source.scoreHome!==row.scoreHome||source.scoreAway!==row.scoreAway||source.kickoffUtc!==row.kickoffUtc)fail("source_binding");
  const payload=buildVerifiedFinalResult(input.day,{...row,matchId:row.canonicalId},source);
  // Never claim same-day provenance for a retrospective observation.
  payload.source=method;payload.verification.method=method;
  payload.generatedAt=generatedAt;payload.verification.generatedAt=generatedAt;
  payload.sources[0]={...payload.sources[0],homeProviderTeamId:final.homeProviderTeamId,awayProviderTeamId:final.awayProviderTeamId,observedAt:final.observedAt,rawSha256:plan.rawSha256,observationKind:"retrospective_provider_response"};
  return {canonicalId:final.canonicalId,payload,observationCount:final.observationCount};
 });
 const manifest={schema:"ai-matchlab.retrospective-settlement-sandbox.v1",dayKey:input.day,generatedAt,rawSha256:plan.rawSha256,planSha256:digest(plan),canonicalSha256:digest(canonicalRows),runtimeBeforeSha256:digest(runtimeBefore),runtimeAfterSha256:digest(runtimeAfter),finalsSha256:digest(finals),finalCount:finals.length,protectedCount:projection.boundary.protectedCanonicalIds.length,authority:authority(),fullOperationalCoverage:false};
 return {manifest,finals,semantics};
}
export function verifyRetrospectiveSettlement({candidate,expectedManifestSha256,...input}){
 if(!candidate||digest(candidate.manifest)!==expectedManifestSha256)fail("manifest_digest");
 const expected=buildRetrospectiveSettlement(input);
 if(!equal(candidate,expected))fail("semantic_replay_mismatch");
 return {status:"RETROSPECTIVE_SETTLEMENT_SANDBOX_VERIFIED",manifestSha256:expectedManifestSha256,finalCount:expected.finals.length,protectedCount:expected.manifest.protectedCount,authority:authority(),fullOperationalCoverage:false};
}
