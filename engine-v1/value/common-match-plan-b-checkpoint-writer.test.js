import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {buildMarketSelectedPlanAObservation} from './market-selected-plan-a-observation.js';
import {persistMarketSelectedPlanACandidate} from './market-selected-plan-a-capture-store.js';
import {persistCommonMatchPlanBFromSharedCandidate} from './common-match-plan-b-capture-store.js';
import {checkpointCommonMatchPlanBCandidates} from '../jobs/checkpoint-common-match-plan-b-candidates.mjs';
const day='2026-12-07',now=day+'T08:00:00Z',kickoffUtc=day+'T18:00:00Z',cid='cid_test_20261207';
function setup(t,{commitA=true,agree=true}={}){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'plan-b-checkpoint-'));t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const root=path.join(tmp,'work'),remote=path.join(tmp,'remote');fs.mkdirSync(root);
 const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
 git('init','--initial-branch=main','-q');git('config','user.name','Test');git('config','user.email','test@example.invalid');git('config','core.autocrlf','false');git('config','commit.gpgsign','false');git('commit','--allow-empty','-qm','base');
 const sources=Object.fromEntries(['A','A2','B','B2'].map(k=>[k,{plan:{date:day,ok:true,count:1,picks:[{canonicalMatchId:cid,market:'BTTS',pick:!agree&&k==='A2'?'no':'yes',kickoffUtc,score:.7,modelProb:.7}],generatedAt:now},audit:{date:day,ok:true,fixtureUniverse:{count:1,hash:'shared'},evaluationAccounting:{complete:true,inputGapFixtures:0}}}]));
 const a=persistMarketSelectedPlanACandidate(path.join(root,'data'),buildMarketSelectedPlanAObservation({day,now,sources,fixtures:[{canonicalMatchId:cid,kickoffUtc,status:'NS',leagueSlug:'eng.1'}]}));
 const b=persistCommonMatchPlanBFromSharedCandidate({root:path.join(root,'data'),sourceFile:a.file,sourceSha256:a.sha256});
 if(commitA){git('add',path.relative(root,a.file));git('commit','-qm','A evidence');}
 execFileSync('git',['init','--bare','--initial-branch=main','-q',remote]);git('remote','add','origin',remote);git('push','-q','origin','main');
 const env={GITHUB_ACTIONS:'true',GITHUB_REF_NAME:'main',AIML_MARKET_SELECTED_PLAN_A_ENABLED:'1',AIML_MARKET_SELECTED_PLAN_A_START_DAY:day,AIML_COMMON_MATCH_PLAN_B_CHECKPOINT_ENABLED:'1'};
 return {root,git,a,b,env,run:(opts={})=>checkpointCommonMatchPlanBCandidates({root,day,env,clock:()=>day+'T09:00:00Z',...opts})};
}
test('B commits only its independent candidate and preserves A and unrelated index',t=>{
 const x=setup(t);fs.writeFileSync(path.join(x.root,'unrelated'),'keep');x.git('add','unrelated');
 const r=x.run();assert.equal(r.status,'REMOTE_CANDIDATE_COMMITTED');assert.equal(r.independentTrustedTimestamp,false);assert.equal(r.publicationAuthorized,false);
 assert.equal(r.files.length,1);assert.equal(r.files[0].sha256,x.b.sha256);assert.equal(x.git('show','--format=','--name-only','HEAD'),r.files[0].path);
 assert.equal(x.git('diff','--cached','--name-only'),'unrelated');assert.equal(x.run().status,'UNCHANGED');
});
test('B requires a matching committed A capture and explicit separate activation',t=>{
 const x=setup(t,{commitA:false}),head=x.git('rev-parse','HEAD');
 assert.equal(x.run({env:{...x.env,AIML_COMMON_MATCH_PLAN_B_CHECKPOINT_ENABLED:'0'}}).status,'NOT_APPLICABLE');
 assert.throws(()=>x.run(),/shared_committed_capture_required/);assert.equal(x.git('rev-parse','HEAD'),head);
});
test('common match without agreed selection is still subject to kickoff deadline',t=>{
 const x=setup(t,{agree:false}),head=x.git('rev-parse','HEAD');
 assert.equal(x.run({clock:()=>kickoffUtc}).status,'HOLD');assert.equal(x.git('rev-parse','HEAD'),head);
});
