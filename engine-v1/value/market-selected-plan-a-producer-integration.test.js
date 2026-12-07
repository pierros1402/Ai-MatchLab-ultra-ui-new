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
test('common producer captures actual shared compute envelope without rerunning models or replacing U1',async t=>{
 const i=setup(t);
 const result=await buildUnifiedProductionDay(i.day,{nowFn:()=>i.now,dependencies:i.dependencies,onMarketSelectedPlanACandidate:input=>captureMarketSelectedPlanAFromProducer({...input,root:i.candidateRoot})});
 assert.equal(i.calls(),4);assert.equal(result.count,0);
 assert.equal(result.marketSelectedPlanACandidate.status,'CAPTURED');
 const receipt=result.marketSelectedPlanACandidate.receipt;
 const observation=readMarketSelectedPlanACandidate(receipt.file,receipt.sha256);
 assert.equal(observation.count,3);assert.equal(observation.sourceCapture.inputFiles.length,9);assert.equal(observation.publicationAuthorized,false);
 const legacy=JSON.parse(fs.readFileSync(path.join(i.root,'public-plan.json'),'utf8'));
 assert.equal(legacy.id,'plan-u1');assert.equal(legacy.count,0);
});
test('disabled hook and failed candidate sink preserve existing production projection',async t=>{
 const i=setup(t);
 const a=await buildUnifiedProductionDay(i.day,{nowFn:()=>i.now,dependencies:i.dependencies});
 assert.equal(a.marketSelectedPlanACandidate,undefined);assert.equal(fs.existsSync(i.candidateRoot),false);
 const before=fs.readFileSync(path.join(i.root,'public-plan.json'));
 const b=await buildUnifiedProductionDay(i.day,{nowFn:()=>i.now,dependencies:i.dependencies,onMarketSelectedPlanACandidate:()=>{throw Error('synthetic_candidate_failure');}});
 assert.equal(b.marketSelectedPlanACandidate.status,'HOLD');assert.equal(b.marketSelectedPlanACandidate.publicationAuthorized,false);
 assert.equal(b.count,a.count);assert.equal(b.records,a.records);assert.deepEqual(fs.readFileSync(path.join(i.root,'public-plan.json')),before);
});
test('settle-only invocation does not call prospective candidate sink',async t=>{
 const i=setup(t);
 await buildUnifiedProductionDay(i.day,{nowFn:()=>i.now,dependencies:i.dependencies});
 let calls=0;
 const r=await buildUnifiedProductionDay(i.day,{capture:false,nowFn:()=>i.now,dependencies:i.dependencies,onMarketSelectedPlanACandidate:()=>{calls++;}});
 assert.equal(calls,0);assert.equal(i.calls(),4);assert.equal(r.marketSelectedPlanACandidate,undefined);
});
