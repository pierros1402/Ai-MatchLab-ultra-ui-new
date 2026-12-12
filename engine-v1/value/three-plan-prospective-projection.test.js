import test from 'node:test';
import assert from 'node:assert/strict';
import {buildMarketSelectedPlanAObservation} from './market-selected-plan-a-observation.js';
import {projectCommonMatchPlanBFromCapture} from './common-match-plan-b.js';
import {projectShadowPlanCFromCapture} from './shadow-plan-c.js';
import {projectThreePlanProspectiveCandidate} from './three-plan-prospective-projection.js';
const day='2026-12-07',now=day+'T08:00:00Z',kickoffUtc=day+'T18:00:00Z',cid='cid_test_20261207';
const fixture={canonicalMatchId:cid,kickoffUtc,status:'NS',leagueSlug:'test.1',leagueName:'Test League',homeTeam:'Home',awayTeam:'Away'};
const envelope={ok:true,date:day,count:1,fixtures:[fixture]};
function inputs({at=now,empty=false}={}){
 const audit={date:day,ok:true,fixtureUniverse:{count:1,hash:'test'},evaluationAccounting:{complete:true,inputGapFixtures:0}};
 const row=(market,pick)=>({canonicalMatchId:cid,market,pick,kickoffUtc,score:.85,modelProb:.85});
 const sources=Object.fromEntries(['A','A2','B','B2'].map(k=>{const picks=empty?[]:[row('BTTS','yes'),row('OU25','over'),row('1X2','HOME')];return [k,{plan:{date:day,ok:true,count:picks.length,picks,generatedAt:at},audit}]}));
 const a=buildMarketSelectedPlanAObservation({day,now:at,sources,fixtures:[fixture]});
 return {day,observations:[a,projectCommonMatchPlanBFromCapture(a.sourceCapture),projectShadowPlanCFromCapture(a.sourceCapture)],fixtureEnvelope:envelope};
}
test('real shared selector outputs project all three without exposing internal routing',()=>{
 const p=projectThreePlanProspectiveCandidate(inputs());
 assert.equal(p.status,'RESEARCH_CANDIDATE');
 assert.deepEqual(p.plans.map(x=>x.label),['Plan A','Plan B','Plan C']);
 assert.deepEqual(p.plans.map(x=>x.picks.length),[3,3,3]);
 assert.equal(p.plans[1].commonMatchCount,1);
 for(const [i,plan] of p.plans.entries())for(const row of plan.picks){
  assert.equal(row.homeTeam,'Home');assert.equal(row.result,'UNRESOLVED');assert.equal(row.finalScore,null);
  assert.equal(row.modelScores.length,i===0?1:4);
  assert.equal(row.sourceSelections,undefined);assert.equal(row.sourceScores,undefined);assert.equal(row.source,undefined);
 }
 assert.equal(p.publicationAuthorized,false);assert.equal(p.independentTrustedTimestamp,false);assert.equal(p.performanceCertified,false);
});
test('missing input does not become zero picks',()=>{
 const p=projectThreePlanProspectiveCandidate({day,observations:[null,null,null],fixtureEnvelope:envelope});
 assert.equal(p.status,'NOT_AVAILABLE');assert(p.plans.every(x=>x.picks===null&&x.summary===null));
 const x=inputs();x.observations[1]=null;
 assert.equal(projectThreePlanProspectiveCandidate(x).status,'HOLD');
});
test('cross-capture, modified and wrong-day inputs fail closed',()=>{
 const a=inputs();a.observations[1]=inputs({at:day+'T08:05:00Z'}).observations[1];
 assert.equal(projectThreePlanProspectiveCandidate(a).status,'HOLD');
 const b=inputs();b.observations[2].picks[0].pick='under';
 assert.equal(projectThreePlanProspectiveCandidate(b).status,'HOLD');
 assert.equal(projectThreePlanProspectiveCandidate({...inputs(),day:'2026-12-08'}).status,'HOLD');
});
test('wrong fixture binding or duplicate identity fails closed',()=>{
 for(const fixtures of [[],[fixture,fixture],[{...fixture,kickoffUtc:day+'T19:00:00Z'}],[{...fixture,leagueSlug:'other.1'}]]){
  assert.equal(projectThreePlanProspectiveCandidate({...inputs(),fixtureEnvelope:{...envelope,count:fixtures.length,fixtures}}).status,'HOLD');
 }
});
test('an accounted empty capture is explicitly not certified zero',()=>{
 const p=projectThreePlanProspectiveCandidate(inputs({empty:true}));
 assert.equal(p.status,'RESEARCH_CANDIDATE');assert.equal(p.zeroPicksCertified,false);
 assert(p.plans.every(x=>x.picks.length===0&&x.summary.hitRate===null));
});
