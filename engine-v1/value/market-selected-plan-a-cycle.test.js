import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildUnifiedProductionDay, runUnifiedProductionCli } from '../jobs/build-unified-production-day.js';
import { captureMarketSelectedPlanAFromProducer } from './market-selected-plan-a-producer.js';
import { readMarketSelectedPlanACandidate } from './market-selected-plan-a-capture-store.js';
import { readCommonMatchPlanBCandidate } from './common-match-plan-b-capture-store.js';
import { readShadowPlanCCandidate } from './shadow-plan-c-capture-store.js';
import { athensDayKey,shiftDay } from '../core/daykey.js';

function setup(t){
 const sandbox=fs.mkdtempSync(path.join(os.tmpdir(),'plan-a-integration-'));
 t.after(()=>fs.rmSync(sandbox,{recursive:true,force:true}));
 const now=new Date().toISOString(),day=shiftDay(athensDayKey(new Date(now)),1),kickoffUtc=day+'T19:00:00Z';
 const fixture={canonicalId:'cid_plan_a_integration',leagueSlug:'eng.1',homeTeam:'Home',awayTeam:'Away',kickoffUtc,status:'PRE'};
 const pick=(market,side)=>({canonicalMatchId:fixture.canonicalId,matchId:fixture.canonicalId,market,pick:side,kickoffUtc,score:.7,modelProb:.7});
 const readiness={date:day,complete:true,status:'COMPLETE',summary:{fixtures:1,ready:1},rows:[{canonicalId:fixture.canonicalId,status:'READY',reasons:[],modelAssessmentAvailable:true}]};
 let calls=0;
 const emit=(options,picks)=>{calls++;assert.equal(options.computeOnly,true);const u=options.buildUniverse(day);return {result:{ok:true,date:day,generatedAt:now,count:picks.length,picks},audit:{ok:true,date:day,fixtureUniverse:{schema:u.schema,source:u.source,count:u.count,hash:u.hash,canonicalIds:u.canonicalIds},evaluationAccounting:{complete:true,inputGapFixtures:0}}};};
 const root=path.join(sandbox,'legacy'),candidateRoot=path.join(sandbox,'data');
 const dependencies={root,detailsAudit:()=>({ok:true}),fixtures:()=>[fixture],buildA:async(d,o)=>emit(o,o.opponentAdjusted?[pick('1X2','home')]:[]),buildB:(d,o)=>emit(o,o.outputMode==='plan-b-observation'?[pick('OU25','over'),pick('BTTS','yes')]:[]),coverage:async()=>{},readiness:()=>readiness,checkpoint:()=>{},finals:()=>({rows:[],canonicalById:new Map(),canonicalIdentityAmbiguities:[]}),proof:()=>({status:'UNPROVEN'})};
 return {day,now,dependencies,root,candidateRoot,calls:()=>calls};
}
import { bindMarketSelectedPlanACapture,marketSelectedPlanAStartDay } from './market-selected-plan-a-cycle.js';
test('explicit opt-in common producer adapter preserves default and captures shared inputs',async t=>{
 const i=setup(t),root=path.dirname(i.root);
 const run=bindMarketSelectedPlanACapture({buildCombined:buildUnifiedProductionDay,root,startDay:i.day,clock:()=>i.now});
 const result=await run(i.day,{nowFn:()=>i.now,dependencies:i.dependencies});
 assert.equal(i.calls(),4);assert.equal(result.marketSelectedPlanACandidate.status,'CAPTURED');
 const receipt=result.marketSelectedPlanACandidate.receipt;
 assert.equal(readMarketSelectedPlanACandidate(receipt.file,receipt.sha256).count,3);
 assert.equal(result.count,0);assert.equal(receipt.publicationAuthorized,false);
 const b=receipt.commonMatchPlanB;
 assert.equal(b.status,'CAPTURED');assert.equal(b.publicationAuthorized,false);
 assert.equal(b.receipt.sourceCandidateSha256,receipt.sha256);
 const aObservation=readMarketSelectedPlanACandidate(receipt.file,receipt.sha256),bObservation=readCommonMatchPlanBCandidate(b.receipt.file,b.receipt.sha256);
 assert.deepEqual(bObservation.sourceCapture,aObservation.sourceCapture);
 assert.equal(bObservation.count,0);assert.equal(bObservation.zeroPicksCertified,false);
 assert.notEqual(b.receipt.file,receipt.file);
 const c=receipt.shadowPlanC;
 assert.equal(c.status,'CAPTURED');assert.equal(c.publicationAuthorized,false);
 const cObservation=readShadowPlanCCandidate(c.receipt.file,c.receipt.sha256);
 assert.deepEqual(cObservation.sourceCapture,aObservation.sourceCapture);
 assert.equal(cObservation.count,0);assert.equal(cObservation.zeroPicksCertified,false);
 assert.equal(new Set([receipt.file,b.receipt.file,c.receipt.file]).size,3);
 const settled=await run(i.day,{capture:false,nowFn:()=>i.now,dependencies:i.dependencies});
 assert.equal(settled.marketSelectedPlanACandidate,undefined);assert.equal(i.calls(),4);
});
test('activation is off by default and malformed dates or competing sinks fail closed',async t=>{
 const i=setup(t);
 assert.equal(marketSelectedPlanAStartDay({}),null);
 assert.throws(()=>marketSelectedPlanAStartDay({AIML_MARKET_SELECTED_PLAN_A_ENABLED:'1',AIML_MARKET_SELECTED_PLAN_A_START_DAY:'2026-02-30'}),/activation_day_required/);
 const root=path.dirname(i.root),run=bindMarketSelectedPlanACapture({buildCombined:buildUnifiedProductionDay,root,startDay:null,clock:()=>i.now});
 const result=await run(i.day,{nowFn:()=>i.now,dependencies:i.dependencies});
 assert.equal(result.marketSelectedPlanACandidate,undefined);assert.equal(fs.existsSync(i.candidateRoot),false);
 const active=bindMarketSelectedPlanACapture({buildCombined:buildUnifiedProductionDay,root,startDay:i.day,clock:()=>i.now});
 await assert.rejects(active(i.day,{onMarketSelectedPlanACandidate:()=>{}}),/sink_conflict/);
});

test('CLI default off and invalid activation preserve legacy capture and deny publication',async t=>{
 const i=setup(t),root=path.dirname(i.root);
 const run=env=>runUnifiedProductionCli(i.day,{env,root,clock:()=>i.now,buildCombined:(d,o)=>buildUnifiedProductionDay(d,{...o,dependencies:i.dependencies})});
 const legacy=await run({});
 assert.equal(legacy.marketSelectedPlanACandidate,undefined);
 assert.equal(fs.existsSync(i.candidateRoot),false);
 const held=await run({AIML_MARKET_SELECTED_PLAN_A_ENABLED:'1'});
 assert.equal(held.marketSelectedPlanACandidate.status,'HOLD');
 assert.equal(held.marketSelectedPlanACandidate.publicationAuthorized,false);
 assert.equal(held.count,legacy.count);
 assert.equal(fs.existsSync(i.candidateRoot),false);
 assert.equal(i.calls(),8);
});
test('CLI opt-in captures through ordinary and research configuration HOLD paths',async t=>{
 const i=setup(t),root=path.dirname(i.root);
 const env={AIML_MARKET_SELECTED_PLAN_A_ENABLED:'1',AIML_MARKET_SELECTED_PLAN_A_START_DAY:i.day};
 const run=(env,capture=true)=>runUnifiedProductionCli(i.day,{env,capture,root,clock:()=>i.now,buildCombined:(d,o)=>buildUnifiedProductionDay(d,{...o,dependencies:i.dependencies})});
 const first=await run(env);
 assert.equal(first.marketSelectedPlanACandidate.status,'CAPTURED');
 assert.equal(readMarketSelectedPlanACandidate(first.marketSelectedPlanACandidate.receipt.file,first.marketSelectedPlanACandidate.receipt.sha256).count,3);
 const second=await run({...env,AIML_AB_RESEARCH_ENABLED:'1'});
 assert.equal(second.autonomousResearch.status,'HOLD');
 assert.equal(second.marketSelectedPlanACandidate.status,'CAPTURED');
 assert.equal(second.marketSelectedPlanACandidate.publicationAuthorized,false);
 const settled=await run(env,false);
 assert.equal(settled.marketSelectedPlanACandidate,undefined);
 assert.equal(i.calls(),8);
});
test('CLI research routing passes the bound candidate sink when research is configured but not yet active',async t=>{
 const i=setup(t),root=path.dirname(i.root);
 const env={AIML_MARKET_SELECTED_PLAN_A_ENABLED:'1',AIML_MARKET_SELECTED_PLAN_A_START_DAY:i.day,AIML_AB_RESEARCH_ENABLED:'1',AIML_AB_RESEARCH_START_DAY:shiftDay(i.day,1)};
 const result=await runUnifiedProductionCli(i.day,{env,root,clock:()=>i.now,buildCombined:(d,o)=>buildUnifiedProductionDay(d,{...o,dependencies:i.dependencies})});
 assert.equal(result.marketSelectedPlanACandidate.status,'CAPTURED');
 assert.equal(result.marketSelectedPlanACandidate.publicationAuthorized,false);
 assert.equal(i.calls(),4);
});
test('CLI both invalid configurations report independent HOLDs without suppressing legacy',async t=>{
 const i=setup(t),root=path.dirname(i.root);
 const result=await runUnifiedProductionCli(i.day,{env:{AIML_AB_RESEARCH_ENABLED:'1',AIML_MARKET_SELECTED_PLAN_A_ENABLED:'1'},root,clock:()=>i.now,buildCombined:(d,o)=>buildUnifiedProductionDay(d,{...o,dependencies:i.dependencies})});
 assert.equal(result.autonomousResearch.status,'HOLD');
 assert.equal(result.marketSelectedPlanACandidate.status,'HOLD');
 assert.equal(result.marketSelectedPlanACandidate.publicationAuthorized,false);
 assert.equal(fs.existsSync(i.candidateRoot),false);
 assert.equal(i.calls(),4);
});

test('B storage failure reports independent HOLD without suppressing valid A or repeating model calls',async t=>{
 const i=setup(t),root=path.dirname(i.root);
 fs.mkdirSync(i.candidateRoot,{recursive:true});
 fs.writeFileSync(path.join(i.candidateRoot,'common-match-plan-b-candidates'),'blocked');
 const run=bindMarketSelectedPlanACapture({buildCombined:buildUnifiedProductionDay,root,startDay:i.day,clock:()=>i.now});
 const result=await run(i.day,{nowFn:()=>i.now,dependencies:i.dependencies});
 assert.equal(i.calls(),4);assert.equal(result.marketSelectedPlanACandidate.status,'CAPTURED');
 const receipt=result.marketSelectedPlanACandidate.receipt;
 assert.equal(readMarketSelectedPlanACandidate(receipt.file,receipt.sha256).count,3);
 assert.equal(receipt.commonMatchPlanB.status,'HOLD');assert.equal(receipt.commonMatchPlanB.publicationAuthorized,false);
 assert.equal(receipt.shadowPlanC.status,'CAPTURED');
 assert.equal(result.count,0);
});

test('C storage failure preserves valid A and B without repeating model calls',async t=>{
 const i=setup(t),root=path.dirname(i.root);
 fs.mkdirSync(i.candidateRoot,{recursive:true});
 fs.writeFileSync(path.join(i.candidateRoot,'shadow-plan-c-candidates'),'blocked');
 const run=bindMarketSelectedPlanACapture({buildCombined:buildUnifiedProductionDay,root,startDay:i.day,clock:()=>i.now});
 const result=await run(i.day,{nowFn:()=>i.now,dependencies:i.dependencies});
 const receipt=result.marketSelectedPlanACandidate.receipt;
 assert.equal(i.calls(),4);assert.equal(result.marketSelectedPlanACandidate.status,'CAPTURED');
 assert.equal(receipt.commonMatchPlanB.status,'CAPTURED');assert.equal(receipt.shadowPlanC.status,'HOLD');
 assert.equal(receipt.shadowPlanC.publicationAuthorized,false);assert.equal(result.count,0);
});
