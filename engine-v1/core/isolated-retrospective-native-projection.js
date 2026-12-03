import {isDeepStrictEqual as equal} from "node:util";
import {verifyRetrospectiveAdmission} from "./isolated-retrospective-admission.js";
import {buildExactProviderIsolationBoundary} from "./exact-provider-isolation-boundary.js";
import {mergeMonotonicStatusObservation,isCanonicalStatusBundleField} from "./canonical-status-monotonicity.js";
import {assertCanonicalStatusCoherence} from "./canonical-status-coherence.js";
import {isPlayedFinal} from "./non-played-state.js";
const fail=r=>{throw Error("retrospective_native_projection:"+r);};
const authority=()=>({productionWrite:false,publication:false,settlement:false});

// Use the existing monotonic status contract, not a second status engine.
// Every non-admitted row is frozen, including rows outside the original quarantine.
export function buildRetrospectiveNativeProjection({plan,input}){
 verifyRetrospectiveAdmission(plan,input);
 const original=buildExactProviderIsolationBoundary({dayKey:input.day,report:JSON.parse(input.reportBytes),rows:input.rows});
 const admitted=new Map(plan.admitted.map(r=>[r.canonicalId,r]));
 const frozen=new Map(input.rows.filter(r=>!admitted.has(r.canonicalId)).map(r=>[r.canonicalId,structuredClone(r)]));
 const projected=input.rows.map(row=>{
  const final=admitted.get(row.canonicalId);
  if(!final)return structuredClone(row);
  if(row.providerTeamIdentityConflict===true)fail("provider_identity_conflict");
  // Existing terminal evidence is never rewritten, even with agreeing scores.
  if(final.canonicalAlreadyTerminal){
   if(!isPlayedFinal(row)||row.scoreHome!==final.scoreHome||row.scoreAway!==final.scoreAway)fail("existing_terminal_mismatch");
   return structuredClone(row);
  }
  if(row.authoritativeTerminalWriteback||row.penalties!=null||row.decidedBy)fail("protected_terminal_metadata");
  const incoming={status:"FT",statusType:"STATUS_FINAL",rawStatus:"STATUS_FINAL",
   operationalState:"TERMINAL_CONFIRMED",minute:"FT",isDisplayFinal:true,
   scoreHome:final.scoreHome,scoreAway:final.scoreAway,
   resultSource:"flashscore_retrospective_preview",
   lastSeenAt:final.observedAt};
  if(Object.hasOwn(row,"homeScore"))incoming.homeScore=final.scoreHome;
  if(Object.hasOwn(row,"awayScore"))incoming.awayScore=final.scoreAway;
  const merged=mergeMonotonicStatusObservation(row,incoming);
  if(!isPlayedFinal(merged)||merged.scoreHome!==final.scoreHome||merged.scoreAway!==final.scoreAway)fail("native_transition_refused");
  for(const key of new Set([...Object.keys(row),...Object.keys(merged)])){
   if(isCanonicalStatusBundleField(key)||key==="lastSeenAt")continue;
   if(!equal(row[key],merged[key]))fail("non_status_field_changed");
  }
  assertCanonicalStatusCoherence([merged]);
  return merged;
 });
 const expected=structuredClone(projected);
 function verifyCandidateRows(rows){
  original.verifyCandidateRows(rows);
  if(rows.length!==expected.length)fail("membership_changed");
  const byId=new Map(rows.map(r=>[r.canonicalId,r]));
  if(byId.size!==expected.length)fail("duplicate_identity");
  for(const row of expected)if(!equal(byId.get(row.canonicalId),row))fail("candidate_row_drift");
  for(const [id,row] of frozen)if(!equal(byId.get(id),row))fail("held_row_drift");
  return {ok:true,status:"RETROSPECTIVE_NATIVE_PROJECTION_VERIFIED",protectedCount:frozen.size,authority:authority()};
 }
 verifyCandidateRows(projected);
 return {rows:projected,changedCount:projected.filter((r,i)=>!equal(r,input.rows[i])).length,
  boundary:Object.freeze({dayKey:input.day,protectedCanonicalIds:Object.freeze([...frozen.keys()].sort()),verifyCandidateRows}),
  authority:authority(),fullOperationalCoverage:false};
}
