import {buildUnifiedShadow,validateUnifiedShadow,signature,selectionKey} from './unified-shadow.js';

const plans=['A','A2','B','B2'];
const schema='ai-matchlab.common-match-plan-b-observation.v1';
/** Four-way match membership is distinct from four-way agreement on a bet.
 * Retain common matches even when their markets differ. Only identical
 * market/side selections across all four are actionable research picks.
 * No extra scoring, probability blending or retrospective selection. */
function project(capture){
 validateUnifiedShadow(capture);
 const byPlan=new Map(),conflicts=[];
 for(const plan of plans){
  const quality=capture.coverageByPlan?.find(q=>q.plan===plan);
  const rows=capture.baselineSelections?.[plan];
  if(!quality||quality.foundationBlocked!==false||quality.status!=='REPORTED_ACCOUNTED'||!Array.isArray(rows))throw Error('common_plan_b_source_unavailable:'+plan);
  const matches=new Map(),slots=new Map();
  for(const row of rows){
   if(!/^cid_[A-Za-z0-9_]+$/.test(row.canonicalMatchId)||!Number.isFinite(Date.parse(row.kickoffUtc))||row.observedAt!==capture.generatedAt||Date.parse(row.kickoffUtc)-Date.parse(capture.generatedAt)<60000)throw Error('common_plan_b_source_row_invalid');
   const slot=row.canonicalMatchId+'|'+row.market;
   const sides=slots.get(slot)||new Set();sides.add(row.pick);slots.set(slot,sides);
   const list=matches.get(row.canonicalMatchId)||[];list.push(row);matches.set(row.canonicalMatchId,list);
  }
  for(const [slot,sides] of slots)if(sides.size>1)conflicts.push({plan,slot,reason:'opposing_source_sides'});
  byPlan.set(plan,{matches,slots});
 }
 if(capture.upstreamCoverage!=='REPORTED_ACCOUNTED_NOT_FULL_LINEAGE_CERTIFIED')throw Error('common_plan_b_upstream_coverage_unavailable');
 const matches=[],picks=[];
 for(const cid of [...byPlan.get('A').matches.keys()].sort()){
  if(!plans.every(plan=>byPlan.get(plan).matches.has(cid)))continue;
  const rows=plans.flatMap(plan=>byPlan.get(plan).matches.get(cid));
  if(new Set(rows.map(r=>r.kickoffUtc)).size!==1||new Set(rows.map(r=>r.leagueSlug)).size!==1)throw Error('common_plan_b_fixture_binding_conflict');
  const agreed=[];
  for(const row of byPlan.get('A').matches.get(cid)){
   const key=selectionKey(row),slot=cid+'|'+row.market;
   if(!plans.every(plan=>byPlan.get(plan).slots.get(slot)?.size===1&&byPlan.get(plan).matches.get(cid).some(r=>selectionKey(r)===key)))continue;
   agreed.push(key);
   picks.push({canonicalMatchId:cid,matchId:cid,market:row.market,pick:row.pick,kickoffUtc:row.kickoffUtc,leagueSlug:row.leagueSlug,observedAt:capture.generatedAt,sourceSelections:plans.map(plan=>{const r=byPlan.get(plan).matches.get(cid).find(r=>selectionKey(r)===key);return {plan,sourceIndex:r.sourceIndex,score:r.score,scoreField:r.scoreField};})});
  }
  matches.push({canonicalMatchId:cid,kickoffUtc:rows[0].kickoffUtc,leagueSlug:rows[0].leagueSlug,agreedSelectionCount:agreed.length,status:agreed.length?'AGREED_SELECTION':'COMMON_MATCH_NO_IDENTICAL_SELECTION'});
 }
 picks.sort((a,b)=>selectionKey(a).localeCompare(selectionKey(b)));
 conflicts.sort((a,b)=>(a.plan+'|'+a.slot).localeCompare(b.plan+'|'+b.slot));
 return {schema,id:'common-match-plan-b',label:'Plan B',date:capture.date,generatedAt:capture.generatedAt,immutable:true,publicationAuthorized:false,analysisComplete:false,zeroPicksCertified:false,commonMatchCount:matches.length,matches,count:picks.length,picks,conflicts,sourceCaptureSignature:capture.observationSignature,sourceCapture:capture};
}
export function buildCommonMatchPlanBObservation(input){
 return projectCommonMatchPlanBFromCapture(buildUnifiedShadow(input));
}
export function projectCommonMatchPlanBFromCapture(capture){
 const body=project(capture);return {...body,observationSignature:signature(body)};
}
export function validateCommonMatchPlanBObservation(observation){
 if(!observation||observation.schema!==schema||observation.publicationAuthorized!==false)throw Error('common_plan_b_observation_scope_invalid');
 const {observationSignature,...body}=observation;
 if(signature(body)!==observationSignature||signature(project(body.sourceCapture))!==signature(body))throw Error('common_plan_b_observation_replay_mismatch');
 return observation;
}
