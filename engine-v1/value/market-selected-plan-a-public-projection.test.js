import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMarketSelectedPlanAObservation } from './market-selected-plan-a-observation.js';
import { projectMarketSelectedPlanAPreview } from './market-selected-plan-a-public-projection.js';
const day='2026-12-07',now=day+'T08:00:00Z',kickoffUtc=day+'T18:00:00Z',cid='cid_test_20261207';
const fixture={canonicalMatchId:cid,kickoffUtc,status:'NS',leagueSlug:'test.1',leagueName:'Test League',homeTeam:'Home',awayTeam:'Away'};
const envelope={ok:true,date:day,count:1,fixtures:[fixture]};
function capture(){
 const audit={date:day,ok:true,fixtureUniverse:{count:1,hash:'test'},evaluationAccounting:{complete:true}};
 const row=(market,pick)=>({canonicalMatchId:cid,market,pick,kickoffUtc,score:.7,modelProb:.7});
 const sources=Object.fromEntries(Object.entries({A:[],A2:[row('1X2','HOME')],B:[row('OU25','over'),row('BTTS','yes')],B2:[]}).map(([k,picks])=>[k,{plan:{date:day,ok:true,count:picks.length,picks,generatedAt:now},audit}]));
 return buildMarketSelectedPlanAObservation({day,now,sources,fixtures:[fixture]});
}
test('public preview exposes only presentation fields and stays unauthorized',()=>{
 const p=projectMarketSelectedPlanAPreview(day,capture(),envelope);
 assert.equal(p.label,'Plan A');assert.equal(p.status,'RESEARCH_ONLY');assert.equal(p.publicationAuthorized,false);
 assert.equal(p.count,3);assert.equal(p.summary.unresolved,3);
 for(const row of p.picks){
  assert.deepEqual(Object.keys(row).sort(),['canonicalMatchId','matchId','market','pick','kickoffUtc','leagueSlug','confidence','homeTeam','awayTeam','leagueName','result','finalScore'].sort());
  assert.equal(row.result,'UNRESOLVED');assert.equal(row.homeTeam,'Home');assert.equal(row.awayTeam,'Away');
 }
 assert.equal(p.sourceCapture,undefined);
});
test('missing, corrupt and wrong-day observation never appears as qualifying empty plan',()=>{
 const o=capture();
 for(const p of [projectMarketSelectedPlanAPreview(day,null,envelope),projectMarketSelectedPlanAPreview(day,{...o,count:0},envelope),projectMarketSelectedPlanAPreview('2026-12-08',o,envelope)]){
  assert.equal(p.status,'NOT_AVAILABLE');assert.equal(p.publicationAuthorized,false);assert.equal(p.count,0);
 }
});
test('fixture display binding rejects missing, duplicate, wrong league and shifted kickoff',()=>{
 const o=capture();
 for(const e of [undefined,{...envelope,count:0,fixtures:[]},{...envelope,count:2,fixtures:[fixture,fixture]},{...envelope,fixtures:[{...fixture,leagueSlug:'other.1'}]},{...envelope,fixtures:[{...fixture,kickoffUtc:day+'T19:00:00Z'}]}]) assert.equal(projectMarketSelectedPlanAPreview(day,o,e).status,'NOT_AVAILABLE');
});
