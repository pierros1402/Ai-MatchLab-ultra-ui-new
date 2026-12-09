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
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {buildMarketSelectedPlanAObservation} from './market-selected-plan-a-observation.js';
import {persistMarketSelectedPlanACandidate} from './market-selected-plan-a-capture-store.js';
import {persistCommonMatchPlanBFromSharedCandidate,readCommonMatchPlanBCandidate} from './common-match-plan-b-capture-store.js';
function setup(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'common-plan-b-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const x=input(Object.fromEntries(plans.map(k=>[k,[row('one')]])));
 const shared=buildMarketSelectedPlanAObservation(x),saved=persistMarketSelectedPlanACandidate(root,shared);
 const run=(opts={})=>persistCommonMatchPlanBFromSharedCandidate({root,sourceFile:saved.file,sourceSha256:saved.sha256,...opts});
 return {root,shared,saved,run};
}
test('shared candidate produces immutable independent B observation without rescoring',t=>{
 const {shared,saved,run}=setup(t),a=run(),b=run();
 assert.equal(a.created,true);assert.equal(b.created,false);assert.equal(a.sha256,b.sha256);assert.equal(a.sourceCandidateSha256,saved.sha256);
 const o=readCommonMatchPlanBCandidate(a.file,a.sha256);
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
  const outside=fs.mkdtempSync(path.join(os.tmpdir(),'common-plan-b-outside-'));t.after(()=>fs.rmSync(outside,{recursive:true,force:true}));
  fs.symlinkSync(outside,path.join(root,'common-match-plan-b-candidates'),'dir');
  assert.throws(()=>run(),/capture_path_escape/);assert.deepEqual(fs.readdirSync(outside),[]);
 }
});
