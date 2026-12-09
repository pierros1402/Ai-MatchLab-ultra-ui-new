import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { captureMarketSelectedPlanAFromProducer } from './market-selected-plan-a-producer.js';
import { readMarketSelectedPlanACandidate } from './market-selected-plan-a-capture-store.js';
import { digest } from './unified-shadow.js';
import { buildValueFixtureUniverse,valueFixtureUniverseContract } from '../core/value-fixture-universe.js';
function setup(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'plan-a-producer-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const day='2026-12-07',now=day+'T08:00:00Z',kickoffUtc=day+'T18:00:00Z',cid='cid_test_20261207';
 const fixtures=[{canonicalId:cid,kickoffUtc,status:'NS',leagueSlug:'test.1',homeTeam:'Home',awayTeam:'Away'}];
 const fixtureUniverse=valueFixtureUniverseContract(buildValueFixtureUniverse(day,{fixtures}));
 const audit={date:day,ok:true,fixtureUniverse,evaluationAccounting:{complete:true}};
 const row=(market,pick)=>({canonicalMatchId:cid,market,pick,kickoffUtc,score:.7,modelProb:.7});
 const sources=Object.fromEntries(Object.entries({A:[],A2:[row('1X2','HOME')],B:[row('OU25','over'),row('BTTS','yes')],B2:[]}).map(([k,picks])=>[k,{plan:{date:day,ok:true,count:picks.length,picks,generatedAt:now},audit:structuredClone(audit)}]));
 const input={root,day,now,fixtures,sources,run:{runId:'test'},inputFiles:[]};
 const add=(path,body)=>{const raw=Buffer.from(JSON.stringify(body));input.inputFiles.push({path,rawUtf8:raw.toString(),bytes:raw.length,sha256:digest(raw)});};
 for(const [k,s] of Object.entries(sources)){add('computed-inputs/test/'+k.toLowerCase()+'.json',s.plan);add('computed-inputs/test/'+k.toLowerCase()+'-audit.json',s.audit);}
 add('canonical-fixture-read-view.json',fixtures);
 return input;
}
test('producer capture persists only exact source-bound candidate',t=>{
 const i=setup(t),before=JSON.stringify(i);
 const receipt=captureMarketSelectedPlanAFromProducer(i);
 assert.equal(receipt.publicationAuthorized,false);assert.equal(JSON.stringify(i),before);
 assert.equal(readMarketSelectedPlanACandidate(receipt.file,receipt.sha256).count,3);
});
test('producer rejects modified source, bytes, mixed run and duplicate inputs',t=>{
 for(const mutate of [i=>i.sources.B.plan.count=0,i=>i.inputFiles[0].sha256='0'.repeat(64),i=>i.inputFiles[0].path='computed-inputs/other/a.json',i=>i.inputFiles[0].path=i.inputFiles[1].path]){
  const i=setup(t);mutate(i);assert.throws(()=>captureMarketSelectedPlanAFromProducer(i));assert.deepEqual(fs.readdirSync(i.root),[]);
 }
});
test('decoded source credentials are rejected before storage',t=>{
 const i=setup(t);i.sources.B.audit.accessToken='synthetic-test-secret';
 const f=i.inputFiles.find(f=>f.path.endsWith('/b-audit.json')),raw=Buffer.from(JSON.stringify(i.sources.B.audit));
 Object.assign(f,{rawUtf8:raw.toString(),bytes:raw.length,sha256:digest(raw)});
 assert.throws(()=>captureMarketSelectedPlanAFromProducer(i),/credential_field/);assert.deepEqual(fs.readdirSync(i.root),[]);
});
