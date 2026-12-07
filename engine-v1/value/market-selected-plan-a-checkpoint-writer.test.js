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
import {checkpointMarketSelectedPlanACandidates} from '../jobs/checkpoint-market-selected-plan-a-candidates.mjs';
function remoteSetup(t){
 const x=setup(t),remote=sandbox(t);
 execFileSync('git',['init','--bare','--initial-branch=main','-q',remote]);
 x.git('branch','-M','main');x.git('remote','add','origin',remote);x.git('push','-q','origin','main');
 const env={GITHUB_ACTIONS:'true',GITHUB_REF_NAME:'main',AIML_MARKET_SELECTED_PLAN_A_ENABLED:'1',AIML_MARKET_SELECTED_PLAN_A_START_DAY:day};
 return {...x,remote,runCheckpoint:(opts={})=>checkpointMarketSelectedPlanACandidates({root:x.root,day,env,clock:()=>day+'T09:00:00Z',...opts})};
}
test('candidate-only remote checkpoint preserves unrelated staged changes',t=>{
 const x=remoteSetup(t);
 fs.writeFileSync(path.join(x.root,'unrelated.txt'),'keep');x.git('add','unrelated.txt');
 const r=x.runCheckpoint();assert.equal(r.status,'REMOTE_CANDIDATE_COMMITTED');assert.equal(r.publicationAuthorized,false);assert.equal(r.independentTrustedTimestamp,false);
 assert.equal(x.git('rev-parse','HEAD'),r.commit);
 assert.equal(x.git('diff','--cached','--name-only'),'unrelated.txt');
 assert.equal(x.git('show','--format=','--name-only','HEAD'),r.files[0].path);
 assert.equal(x.runCheckpoint().status,'UNCHANGED');
});
test('remote race rejects without rebase or local head movement',t=>{
 const x=remoteSetup(t),head=x.git('rev-parse','HEAD'),other=sandbox(t);
 execFileSync('git',['clone','-q',x.remote,other]);
 const g=(...a)=>execFileSync('git',['-C',other,...a],{encoding:'utf8'}).trim();
 g('config','user.name','Other');g('config','user.email','other@example.invalid');g('config','commit.gpgsign','false');g('commit','--allow-empty','-qm','race');g('push','-q','origin','main');
 const r=x.runCheckpoint();assert.equal(r.status,'HOLD');assert.equal(r.writerMayContinue,false);assert.equal(r.reason,'candidate_remote_state_unresolved');assert.equal(x.git('rev-parse','HEAD'),head);assert.equal(x.git('diff','--cached','--name-only'),'');
});
test('checkpoint disabled and late candidates do not push',t=>{
 const x=remoteSetup(t),head=x.git('rev-parse','HEAD');
 assert.equal(x.runCheckpoint({env:{}}).status,'NOT_APPLICABLE');
 assert.equal(x.runCheckpoint({clock:()=>kickoffUtc}).status,'HOLD');
 assert.equal(x.git('rev-parse','HEAD'),head);
});

test('definite remote rejection at unchanged tip preserves legacy writer eligibility',t=>{
 const x=remoteSetup(t),head=x.git('rev-parse','HEAD');
 const hook=path.join(x.remote,'hooks','pre-receive');
 fs.writeFileSync(hook,'#!/bin/sh\nexit 1\n',{mode:0o755});
 const r=x.runCheckpoint();
 assert.equal(r.status,'HOLD');assert.equal(r.pushAcknowledged,false);
 assert.equal(r.remoteHead,head);assert.equal(r.writerMayContinue,true);
 assert.equal(r.reason,'candidate_push_not_accepted');
 assert.equal(x.git('rev-parse','HEAD'),head);
 assert.equal(x.git('diff','--cached','--name-only'),'');
});
test('remote confirmation after deadline never claims timely capture',t=>{
 const x=remoteSetup(t);let n=0;
 const r=x.runCheckpoint({clock:()=>++n>=5?kickoffUtc:day+'T09:00:00Z'});
 assert.equal(r.status,'HOLD');assert.equal(r.reason,'remote_confirmation_deadline_unproven');
 assert.equal(r.writerMayContinue,true);assert.equal(r.independentTrustedTimestamp,false);
 assert.equal(x.git('rev-parse','HEAD'),r.commit);
});
