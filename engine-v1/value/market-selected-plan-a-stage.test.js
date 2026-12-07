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
import {execFileSync} from 'node:child_process';
import {stageMarketSelectedPlanACandidates} from '../jobs/stage-market-selected-plan-a-candidates.mjs';
function setup(t){
 const root=sandbox(t),git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
 git('init','-q');git('config','user.name','Test');git('config','user.email','test@example.invalid');git('config','core.autocrlf','false');git('config','commit.gpgsign','false');git('commit','--allow-empty','-qm','base');
 const env={GITHUB_ACTIONS:'true',AIML_MARKET_SELECTED_PLAN_A_ENABLED:'1',AIML_MARKET_SELECTED_PLAN_A_START_DAY:day};
 const saved=persistMarketSelectedPlanACandidate(path.join(root,'data'),capture());
 const run=(opts={})=>stageMarketSelectedPlanACandidates({root,day,env,clock:()=>day+'T09:00:00Z',...opts});
 return {root,git,saved,run};
}
test('stage only exact candidate bytes and preserve committed history',t=>{
 const {git,saved,run}=setup(t);
 const result=run();assert.equal(result.files.length,1);assert.equal(result.publicationAuthorized,false);
 assert.equal(git('diff','--cached','--name-only'),result.files[0]);
 git('commit','-qm','candidate');assert.equal(run().status,'UNCHANGED');
 fs.writeFileSync(saved.file,'tampered');assert.throws(()=>run());assert.equal(git('diff','--cached','--name-only'),'');
});
test('default disabled, late and non-workflow paths never stage',t=>{
 const {git,run}=setup(t);
 assert.equal(run({env:{}}).status,'NOT_APPLICABLE');
 assert.equal(run({clock:()=>kickoffUtc}).status,'HOLD');
 assert.throws(()=>run({env:{AIML_MARKET_SELECTED_PLAN_A_ENABLED:'1',AIML_MARKET_SELECTED_PLAN_A_START_DAY:day}}),/requires_workflow/);
 assert.equal(git('diff','--cached','--name-only'),'');
});
test('unexpected entries reject before staging',t=>{
 const {git,saved,run}=setup(t);fs.writeFileSync(path.join(path.dirname(saved.file),'other.json'),'{}');
 assert.throws(()=>run(),/entry_invalid/);assert.equal(git('diff','--cached','--name-only'),'');
});

test('invalid optional activation is a HOLD without index changes',t=>{
 const {git,run}=setup(t);
 const result=run({env:{GITHUB_ACTIONS:'true',AIML_MARKET_SELECTED_PLAN_A_ENABLED:'1'}});
 assert.equal(result.status,'HOLD');assert.equal(result.publicationAuthorized,false);
 assert.equal(git('diff','--cached','--name-only'),'');
});
test('deadline crossed between validation and index transaction rejects',t=>{
 const {git,run}=setup(t);let n=0;
 assert.throws(()=>run({clock:()=>++n===1?day+'T09:00:00Z':kickoffUtc}),/deadline_crossed/);
 assert.equal(git('diff','--cached','--name-only'),'');
});
test('worktree mutation between validation and transaction rejects',t=>{
 const {git,saved,run}=setup(t);let n=0;
 assert.throws(()=>run({clock:()=>{if(++n===1)fs.appendFileSync(saved.file,' ');return day+'T09:00:00Z';}}));
 assert.equal(git('diff','--cached','--name-only'),'');
});
