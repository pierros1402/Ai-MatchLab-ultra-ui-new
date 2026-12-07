import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildUnifiedProductionDay } from '../jobs/build-unified-production-day.js';
import { captureMarketSelectedPlanAFromProducer } from './market-selected-plan-a-producer.js';
import { readMarketSelectedPlanACandidate } from './market-selected-plan-a-capture-store.js';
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
