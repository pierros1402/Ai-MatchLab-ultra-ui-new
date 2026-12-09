import {validateUnifiedShadow,signature,selectionKey,unifiedSpec} from './unified-shadow.js';
/** Independent Plan C identity over the unchanged, pinned Shadow selector.
 * No Plan A or Plan B selection policy participates in this projection. */
export function projectShadowPlanCFromCapture(capture){
 validateUnifiedShadow(capture);
 if(capture.upstreamCoverage!=='REPORTED_ACCOUNTED_NOT_FULL_LINEAGE_CERTIFIED')throw Error('shadow_plan_c_upstream_coverage_unavailable');
 const seen=new Set(),slots=new Set();
 const picks=capture.picks.map(p=>{
  const key=selectionKey(p),slot=p.canonicalMatchId+'|'+p.market;
  if(seen.has(key)||slots.has(slot)||!/^cid_[A-Za-z0-9_]+$/.test(p.canonicalMatchId)||!unifiedSpec.markets.includes(p.market)||!Number.isFinite(Date.parse(p.kickoffUtc))||Date.parse(p.kickoffUtc)-Date.parse(capture.generatedAt)<unifiedSpec.minimumLeadSeconds*1000)throw Error('shadow_plan_c_selection_invalid');
  seen.add(key);slots.add(slot);
  return {...p,observedAt:capture.generatedAt};
 });
 const body={schema:'ai-matchlab.shadow-plan-c-observation.v1',id:'shadow-plan-c',label:'Plan C',date:capture.date,generatedAt:capture.generatedAt,immutable:true,publicationAuthorized:false,analysisComplete:false,zeroPicksCertified:false,policyId:capture.candidateId,policySha256:capture.specSha256,count:picks.length,picks,sourceCaptureSignature:capture.observationSignature,sourceCapture:capture};
 return {...body,observationSignature:signature(body)};
}
export function validateShadowPlanCObservation(observation){
 if(!observation||observation.schema!=='ai-matchlab.shadow-plan-c-observation.v1'||observation.publicationAuthorized!==false)throw Error('shadow_plan_c_observation_scope_invalid');
 const replay=projectShadowPlanCFromCapture(observation.sourceCapture);
 if(signature(replay)!==signature(observation))throw Error('shadow_plan_c_observation_replay_mismatch');
 return observation;
}
