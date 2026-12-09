import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildMarketSelectedPlanAObservation } from './market-selected-plan-a-observation.js';
import { persistMarketSelectedPlanACandidate } from './market-selected-plan-a-capture-store.js';
import { verifyMarketSelectedPlanAGitCustody } from './market-selected-plan-a-git-custody.js';
const day='2026-12-07',now=day+'T08:00:00Z',kickoffUtc=day+'T18:00:00Z',cid='cid_test_20261207';
function capture(){
 const audit={date:day,ok:true,fixtureUniverse:{count:1,hash:'test'},evaluationAccounting:{complete:true}};
 const row=(market,pick)=>({canonicalMatchId:cid,market,pick,kickoffUtc,score:.7,modelProb:.7});
 const sources=Object.fromEntries(Object.entries({A:[],A2:[row('1X2','HOME')],B:[row('OU25','over')],B2:[]}).map(([k,picks])=>[k,{plan:{date:day,ok:true,count:picks.length,picks,generatedAt:now},audit}]));
 return buildMarketSelectedPlanAObservation({day,now,sources,fixtures:[{canonicalMatchId:cid,kickoffUtc,status:'NS'}]});
}
function repo(t,commitTime=day+'T09:00:00Z'){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'plan-a-custody-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8',env:{...process.env,GIT_AUTHOR_DATE:commitTime,GIT_COMMITTER_DATE:commitTime}}).trim();
 git('init','-q');git('config','user.name','Test');git('config','user.email','test@example.invalid');git('config','core.autocrlf','false');git('config','commit.gpgsign','false');
 const saved=persistMarketSelectedPlanACandidate(path.join(root,'data'),capture());
 const repoPath=path.relative(root,saved.file).split(path.sep).join('/');
 git('add','--',repoPath);git('commit','-qm','original capture');
 const params={repoRoot:root,head:git('rev-parse','HEAD'),repoPath,expectedSha256:saved.sha256};
 return {git,params,saved};
}
test('original candidate bytes and chronological commit verify without publication authority',t=>{
 const {params}=repo(t);const proof=verifyMarketSelectedPlanAGitCustody(params);
 assert.equal(proof.status,'ORIGINAL_GIT_BYTES_VERIFIED');assert.equal(proof.commit,params.head);assert.equal(proof.count,2);assert.equal(proof.independentTrustedTimestamp,false);assert.equal(proof.publicationAuthorized,false);
});
test('late or backdated capture commit is rejected',t=>{
 for(const time of [kickoffUtc,day+'T07:00:00Z']){
  const {params}=repo(t,time);assert.throws(()=>verifyMarketSelectedPlanAGitCustody(params),/custody_time_invalid/);
 }
});
test('wrong expected hash and subsequent mutation restored to original bytes are rejected',t=>{
 const {git,params,saved}=repo(t);
 assert.throws(()=>verifyMarketSelectedPlanAGitCustody({...params,expectedSha256:'0'.repeat(64)}),/custody_bytes_mismatch/);
 const original=fs.readFileSync(saved.file);
 fs.writeFileSync(saved.file,'changed');git('add','--',params.repoPath);git('commit','-qm','mutate');
 fs.writeFileSync(saved.file,original);git('add','--',params.repoPath);git('commit','-qm','restore');
 assert.throws(()=>verifyMarketSelectedPlanAGitCustody({...params,head:git('rev-parse','HEAD')}),/custody_history_mutated/);
});
