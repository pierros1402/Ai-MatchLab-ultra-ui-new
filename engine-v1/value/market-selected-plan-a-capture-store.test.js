import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildMarketSelectedPlanAObservation } from './market-selected-plan-a-observation.js';
import { persistMarketSelectedPlanACandidate,readMarketSelectedPlanACandidate } from './market-selected-plan-a-capture-store.js';
const day='2026-12-07',now=day+'T08:00:00Z',kickoffUtc=day+'T18:00:00Z',cid='cid_test_20261207';
function capture(){
 const audit={date:day,ok:true,fixtureUniverse:{count:1,hash:'test'},evaluationAccounting:{complete:true}};
 const row=(market,pick)=>({canonicalMatchId:cid,market,pick,kickoffUtc,score:.7,modelProb:.7});
 const sources=Object.fromEntries(Object.entries({A:[],A2:[row('1X2','HOME')],B:[row('OU25','over')],B2:[]}).map(([k,picks])=>[k,{plan:{date:day,ok:true,count:picks.length,picks,generatedAt:now},audit}]));
 return buildMarketSelectedPlanAObservation({day,now,sources,fixtures:[{canonicalMatchId:cid,kickoffUtc,status:'NS'}]});
}
function sandbox(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'plan-a-store-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root;}
test('candidate capture creation is exclusive and idempotent',t=>{
 const root=sandbox(t),o=capture();
 const a=persistMarketSelectedPlanACandidate(root,o),b=persistMarketSelectedPlanACandidate(root,o);
 assert.equal(a.created,true);assert.equal(b.created,false);assert.equal(a.sha256,b.sha256);assert.equal(a.publicationAuthorized,false);
 assert.deepEqual(readMarketSelectedPlanACandidate(a.file,a.sha256),o);
 assert.equal(fs.readdirSync(path.dirname(a.file)).length,1);
});
test('existing conflicting bytes are never overwritten',t=>{
 const root=sandbox(t),o=capture(),a=persistMarketSelectedPlanACandidate(root,o);
 fs.writeFileSync(a.file,'tampered');
 assert.throws(()=>persistMarketSelectedPlanACandidate(root,o),/existing_capture_conflict/);
 assert.equal(fs.readFileSync(a.file,'utf8'),'tampered');
 assert.throws(()=>readMarketSelectedPlanACandidate(a.file,a.sha256),/capture_bytes_mismatch/);
 assert.equal(fs.readdirSync(path.dirname(a.file)).length,1);
});
test('invalid observation cannot write candidate files',t=>{
 const root=sandbox(t),o=capture();assert.throws(()=>persistMarketSelectedPlanACandidate(root,{...o,count:0}));
 assert.deepEqual(fs.readdirSync(root),[]);
});
