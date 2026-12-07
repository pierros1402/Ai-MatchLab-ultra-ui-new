import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCommonMatchPlanBObservation,validateCommonMatchPlanBObservation} from './common-match-plan-b.js';
const day='2026-12-07',now=day+'T08:00:00Z',kickoffUtc=day+'T18:00:00Z';
const plans=['A','A2','B','B2'];
const row=(id,market='BTTS',pick='yes')=>({canonicalMatchId:'cid_'+id,market,pick,kickoffUtc,score:.7,modelProb:.7});
function input(picks){
 const fixtures=['one','two','three'].map(id=>({canonicalMatchId:'cid_'+id,kickoffUtc,status:'NS',leagueSlug:'eng.1'}));
 const sources=Object.fromEntries(plans.map(k=>[k,{plan:{date:day,ok:true,count:picks[k].length,picks:picks[k],generatedAt:now},audit:{date:day,ok:true,fixtureUniverse:{count:3,hash:'shared'},evaluationAccounting:{complete:true,inputGapFixtures:0}}}]));
 return {day,now,sources,fixtures};
}
test('four-way match intersection retains differing market match without inventing a pick',()=>{
 const x=input({A:[row('one'),row('two'),row('three')],A2:[row('one'),row('two','OU25','over'),row('three')],B:[row('one'),row('two')],B2:[row('one'),row('two','1X2','home')]});
 const r=buildCommonMatchPlanBObservation(x);
 assert.equal(r.commonMatchCount,2);assert.equal(r.count,1);assert.equal(r.picks[0].canonicalMatchId,'cid_one');
 assert.equal(r.matches.find(m=>m.canonicalMatchId==='cid_two').status,'COMMON_MATCH_NO_IDENTICAL_SELECTION');
 assert.equal(r.picks[0].sourceSelections.length,4);assert.equal(r.publicationAuthorized,false);assert.deepEqual(validateCommonMatchPlanBObservation(r),r);
});
test('opposing side in any source blocks that market without dropping common match',()=>{
 const x=input(Object.fromEntries(plans.map(k=>[k,[row('one'),row('one','OU25','over')]])));
 x.sources.B.plan.picks.push(row('one','BTTS','no'));x.sources.B.plan.count++;
 const r=buildCommonMatchPlanBObservation(x);assert.equal(r.commonMatchCount,1);assert.equal(r.count,1);assert.equal(r.picks[0].market,'OU25');assert.equal(r.conflicts.length,1);
});
test('missing source, incomplete accounting and invalid capture fail closed',()=>{
 const x=input(Object.fromEntries(plans.map(k=>[k,[row('one')]])));
 delete x.sources.B2;assert.throws(()=>buildCommonMatchPlanBObservation(x),/missing_source/);
 const y=input(Object.fromEntries(plans.map(k=>[k,[row('one')]])));y.sources.A.audit.evaluationAccounting.inputGapFixtures=1;
 assert.throws(()=>buildCommonMatchPlanBObservation(y),/source_unavailable/);
 const z=input(Object.fromEntries(plans.map(k=>[k,[row('one')]])));const r=buildCommonMatchPlanBObservation(z);
 r.picks[0].pick='no';assert.throws(()=>validateCommonMatchPlanBObservation(r),/replay_mismatch/);
});
test('complete empty intersection is not a certified zero',()=>{
 const r=buildCommonMatchPlanBObservation(input({A:[row('one')],A2:[row('two')],B:[row('one')],B2:[row('one')]}));
 assert.equal(r.commonMatchCount,0);assert.equal(r.count,0);assert.equal(r.zeroPicksCertified,false);
});
