import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMarketSelectedPlanAObservation,validateMarketSelectedPlanAObservation } from './market-selected-plan-a-observation.js';
import { signature } from './unified-shadow.js';
const day='2026-12-07',now=day+'T08:00:00Z',kickoffUtc=day+'T18:00:00Z',cid='cid_test_20261207';
function fixtureInput(){
  const row=(market,pick,score=.7)=>({canonicalMatchId:cid,market,pick,kickoffUtc,score,modelProb:score});
  const audit={date:day,ok:true,fixtureUniverse:{count:1,hash:'test'},evaluationAccounting:{complete:true}};
  const lists={A:[],A2:[row('1X2','HOME')],B:[row('OU25','over'),row('BTTS','yes')],B2:[]};
  const sources=Object.fromEntries(Object.entries(lists).map(([k,picks])=>[k,{plan:{date:day,ok:true,count:picks.length,picks,generatedAt:now},audit}]));
  return {day,now,sources,fixtures:[{canonicalMatchId:cid,kickoffUtc,status:'NS'}]};
}
test('candidate capture uses source policy without U1 threshold or paired agreement',()=>{
  const input=fixtureInput(),before=JSON.stringify(input);
  const o=buildMarketSelectedPlanAObservation(input);
  assert.equal(o.count,3);assert.equal(o.sourceCapture.count,0);
  assert.equal(o.publicationAuthorized,false);assert.equal(validateMarketSelectedPlanAObservation(o),o);
  assert.equal(JSON.stringify(input),before);
});
test('re-signing altered selection does not bypass replay validation',()=>{
  const o=buildMarketSelectedPlanAObservation(fixtureInput());
  const {observationSignature,...body}=o;
  body.picks=[...body.picks.slice(1)];body.count=body.picks.length;
  assert.throws(()=>validateMarketSelectedPlanAObservation({...body,observationSignature:signature(body)}),/replay_mismatch/);
});
test('blocked required source cannot be projected',()=>{
  const input=fixtureInput();input.sources.B.audit={...input.sources.B.audit,inputFailure:true};
  assert.throws(()=>buildMarketSelectedPlanAObservation(input),/foundation_unavailable/);
});
test('late and non-scheduled fixtures do not enter candidate',()=>{
  const input=fixtureInput();input.fixtures[0].status='FT';
  assert.equal(buildMarketSelectedPlanAObservation(input).count,0);
  const late=fixtureInput();late.now=kickoffUtc;
  assert.equal(buildMarketSelectedPlanAObservation(late).count,0);
});
