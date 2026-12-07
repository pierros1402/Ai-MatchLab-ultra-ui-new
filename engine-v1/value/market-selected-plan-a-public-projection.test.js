import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMarketSelectedPlanAObservation } from './market-selected-plan-a-observation.js';
import { projectMarketSelectedPlanAPreview } from './market-selected-plan-a-public-projection.js';
const day='2026-12-07',now=day+'T08:00:00Z',kickoffUtc=day+'T18:00:00Z',cid='cid_test_20261207';
function capture(){
 const audit={date:day,ok:true,fixtureUniverse:{count:1,hash:'test'},evaluationAccounting:{complete:true}};
 const row=(market,pick)=>({canonicalMatchId:cid,market,pick,kickoffUtc,score:.7,modelProb:.7});
 const sources=Object.fromEntries(Object.entries({A:[],A2:[row('1X2','HOME')],B:[row('OU25','over'),row('BTTS','yes')],B2:[]}).map(([k,picks])=>[k,{plan:{date:day,ok:true,count:picks.length,picks,generatedAt:now},audit}]));
 return buildMarketSelectedPlanAObservation({day,now,sources,fixtures:[{canonicalMatchId:cid,kickoffUtc,status:'NS'}]});
}
test('public preview exposes only presentation fields and stays unauthorized',()=>{
 const p=projectMarketSelectedPlanAPreview(day,capture());
 assert.equal(p.label,'Plan A');assert.equal(p.status,'RESEARCH_ONLY');assert.equal(p.publicationAuthorized,false);
 assert.equal(p.count,3);assert.equal(p.summary.unresolved,3);
 for(const row of p.picks){
  assert.deepEqual(Object.keys(row).sort(),['canonicalMatchId','matchId','market','pick','kickoffUtc','leagueSlug','confidence','result','finalScore'].sort());
  assert.equal(row.result,'UNRESOLVED');
 }
 assert.equal(p.sourceCapture,undefined);
});
test('missing, corrupt and wrong-day observation never appears as qualifying empty plan',()=>{
 const o=capture();
 for(const p of [projectMarketSelectedPlanAPreview(day,null),projectMarketSelectedPlanAPreview(day,{...o,count:0}),projectMarketSelectedPlanAPreview('2026-12-08',o)]){
  assert.equal(p.status,'NOT_AVAILABLE');assert.equal(p.publicationAuthorized,false);assert.equal(p.count,0);
 }
});
