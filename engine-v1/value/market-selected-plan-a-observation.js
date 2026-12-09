import fs from 'node:fs';
import { buildUnifiedShadow, validateUnifiedShadow, signature, digest } from './unified-shadow.js';
import { routeMarketSelectedPlanA, MARKET_SELECTED_PLAN_A_ID } from './market-selected-plan-a.js';

const policyHash=digest(fs.readFileSync(new URL('./market-selected-plan-a-policy.json',import.meta.url),'utf8').replace(/\r\n?/g,'\n'));
const schema='ai-matchlab.market-selected-plan-a-observation.v1';
function project(capture){
  validateUnifiedShadow(capture);
  const sources={};
  for(const plan of ['B','A2']){
    const quality=capture.coverageByPlan?.find(x=>x.plan===plan);
    if(!quality||quality.foundationBlocked!==false||!Array.isArray(capture.baselineSelections?.[plan]))throw Error('market_plan_a_source_foundation_unavailable');
    const picks=capture.baselineSelections[plan];
    sources[plan]={date:capture.date,ok:true,count:picks.length,picks};
  }
  const routed=routeMarketSelectedPlanA({day:capture.date,sources});
  const picks=routed.selections.map(selection=>{
    const row=sources[selection.source].picks[selection.sourceIndex];
    if(!row||row.canonicalMatchId!==selection.canonicalMatchId||row.market!==selection.market||row.pick!==selection.pick||
      !Number.isFinite(Date.parse(row.kickoffUtc))||Date.parse(row.kickoffUtc)-Date.parse(capture.generatedAt)<60000||
      row.observedAt!==capture.generatedAt)throw Error('market_plan_a_capture_binding_invalid');
    return {...selection,sourceIndex:row.sourceIndex,kickoffUtc:row.kickoffUtc,score:row.score,scoreField:row.scoreField,
      confidence:row.confidence,leagueSlug:row.leagueSlug,observedAt:row.observedAt,producerForecastAt:row.producerForecastAt};
  });
  return {schema,policyId:MARKET_SELECTED_PLAN_A_ID,policyHash,date:capture.date,generatedAt:capture.generatedAt,
    immutable:true,publicationAuthorized:false,upstreamCoverage:capture.upstreamCoverage,count:picks.length,picks,
    sourceCapture:capture,sourceCaptureSignature:capture.observationSignature};
}
export function buildMarketSelectedPlanAObservation(input){
  const body=project(buildUnifiedShadow(input));
  return {...body,observationSignature:signature(body)};
}
export function validateMarketSelectedPlanAObservation(observation){
  if(!observation||observation.schema!==schema||observation.publicationAuthorized!==false)throw Error('market_plan_a_observation_scope_invalid');
  const {observationSignature,...body}=observation;
  if(signature(body)!==observationSignature)throw Error('market_plan_a_observation_signature_invalid');
  const expected=project(body.sourceCapture);
  if(signature(expected)!==signature(body))throw Error('market_plan_a_observation_replay_mismatch');
  return observation;
}
