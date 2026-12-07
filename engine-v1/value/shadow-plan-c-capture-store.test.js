import test from 'node:test';
import assert from 'node:assert/strict';
import {projectShadowPlanCFromCapture,validateShadowPlanCObservation} from './shadow-plan-c.js';
const day='2026-12-07',now=day+'T08:00:00Z',kickoffUtc=day+'T18:00:00Z';
const plans=['A','A2','B','B2'];
const row=(id,market='BTTS',pick='yes')=>({canonicalMatchId:'cid_'+id,market,pick,kickoffUtc,score:.8,modelProb:.8});
function input(picks){
 const fixtures=['one','two','three'].map(id=>({canonicalMatchId:'cid_'+id,kickoffUtc,status:'NS',leagueSlug:'eng.1'}));
 const sources=Object.fromEntries(plans.map(k=>[k,{plan:{date:day,ok:true,count:picks[k].length,picks:picks[k],generatedAt:now},audit:{date:day,ok:true,fixtureUniverse:{count:3,hash:'shared'},evaluationAccounting:{complete:true,inputGapFixtures:0}}}]));
 return {day,now,sources,fixtures};
}
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {buildMarketSelectedPlanAObservation} from './market-selected-plan-a-observation.js';
import {persistMarketSelectedPlanACandidate} from './market-selected-plan-a-capture-store.js';
import {persistShadowPlanCFromSharedCandidate,readShadowPlanCCandidate} from './shadow-plan-c-capture-store.js';
function setup(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'shadow-plan-c-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const x=input(Object.fromEntries(plans.map(k=>[k,[row('one')]])));
 const shared=buildMarketSelectedPlanAObservation(x),saved=persistMarketSelectedPlanACandidate(root,shared);
 const run=(opts={})=>persistShadowPlanCFromSharedCandidate({root,sourceFile:saved.file,sourceSha256:saved.sha256,...opts});
 return {root,shared,saved,run};
}
test('shared candidate produces immutable independent C observation without rescoring',t=>{
 const {shared,saved,run}=setup(t),a=run(),b=run();
 assert.equal(a.created,true);assert.equal(b.created,false);assert.equal(a.sha256,b.sha256);assert.equal(a.sourceCandidateSha256,saved.sha256);
 const o=readShadowPlanCCandidate(a.file,a.sha256);
 assert.equal(o.count,1);assert.deepEqual(o.sourceCapture,shared.sourceCapture);assert.equal(o.publicationAuthorized,false);
 assert.equal(fs.readdirSync(path.dirname(a.file)).length,1);
});
test('tampered source and existing output cannot be overwritten',t=>{
 const {saved,run}=setup(t),a=run();
 fs.appendFileSync(a.file,' ');assert.throws(()=>run(),/capture_bytes_mismatch/);
 fs.appendFileSync(saved.file,' ');assert.throws(()=>run(),/capture_bytes_mismatch/);
});
test('foreign source path and symlink output directory are refused',t=>{
 const {root,saved,run}=setup(t);
 const copy=path.join(root,path.basename(saved.file));fs.copyFileSync(saved.file,copy);
 assert.throws(()=>run({sourceFile:copy}),/shared_candidate_path_invalid/);
 if(process.platform!=='win32'){
  const outside=fs.mkdtempSync(path.join(os.tmpdir(),'shadow-plan-c-outside-'));t.after(()=>fs.rmSync(outside,{recursive:true,force:true}));
  fs.symlinkSync(outside,path.join(root,'shadow-plan-c-candidates'),'dir');
  assert.throws(()=>run(),/capture_path_escape/);assert.deepEqual(fs.readdirSync(outside),[]);
 }
});

test('C retains paired-family Shadow selections even without four-way agreement',()=>{
 const x=input({A:[row('one')],A2:[row('one')],B:[],B2:[]});
 const shared=buildMarketSelectedPlanAObservation(x);
 const c=projectShadowPlanCFromCapture(shared.sourceCapture);
 assert.equal(c.count,1);assert.deepEqual(c.picks[0].families,['statistical']);
 assert.equal(c.policyId,shared.sourceCapture.candidateId);
 assert.throws(()=>validateShadowPlanCObservation({...c,count:0}),/replay_mismatch/);
});
test('C preserves the original score floor and never certifies zero',()=>{
 const low={...row('one'),score:.7,modelProb:.7};
 const shared=buildMarketSelectedPlanAObservation(input(Object.fromEntries(plans.map(k=>[k,[low]]))));
 const c=projectShadowPlanCFromCapture(shared.sourceCapture);
 assert.equal(c.count,0);assert.equal(c.zeroPicksCertified,false);
});
