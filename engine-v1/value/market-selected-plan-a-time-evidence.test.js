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
import {generateKeyPairSync,sign} from 'node:crypto';
import {digest} from './unified-shadow.js';
import {verifyMarketSelectedPlanATimeEvidence} from './market-selected-plan-a-time-evidence.js';
function evidence(t){
 const {params}=repo(t);
 const {publicKey,privateKey}=generateKeyPairSync('ed25519');
 const authority={authorityId:'synthetic-authority',keyId:'test-key',publicKeyPem:publicKey.export({type:'spki',format:'pem'}),expectedKeySha256:digest(publicKey.export({type:'spki',format:'der'}))};
 const expectedRepository='test/sandbox';
 const body={schema:'ai-matchlab.market-selected-plan-a-time-evidence.v1',authorityId:authority.authorityId,keyId:authority.keyId,repository:expectedRepository,commit:params.head,repoPath:params.repoPath,sha256:params.expectedSha256,observedAt:day+'T10:00:00.000Z'};
 const signed=(patch={})=>{const b={...body,...patch};return {...b,signature:sign(null,Buffer.from(JSON.stringify(b)),privateKey).toString('base64')};};
 const run=(opts={})=>verifyMarketSelectedPlanATimeEvidence({...params,authority,expectedRepository,receipt:signed(),...opts});
 return {run,signed,authority};
}
test('pinned synthetic authority receipt binds exact committed bytes without publication authority',t=>{
 const {run}=evidence(t);const r=run();assert.equal(r.status,'PINNED_AUTHORITY_TIME_EVIDENCE_VERIFIED');assert.equal(r.publicationAuthorized,false);assert.equal(r.observedAt,day+'T10:00:00.000Z');
});
test('untrusted key, altered receipt and missing authority fail closed',t=>{
 const {run,signed,authority}=evidence(t);
 assert.throws(()=>run({authority:null}),/authority_required/);
 assert.throws(()=>run({authority:{...authority,expectedKeySha256:'0'.repeat(64)}}),/key_pin_mismatch/);
 assert.throws(()=>run({receipt:{...signed(),observedAt:day+'T11:00:00.000Z'}}),/signature_invalid/);
});
test('signed late or backdated time and wrong commit/repository fail closed',t=>{
 const {run,signed}=evidence(t);
 for(const observedAt of [day+'T18:00:00.000Z',day+'T08:30:00.000Z'])assert.throws(()=>run({receipt:signed({observedAt})}),/outside_window/);
 assert.throws(()=>run({receipt:signed({commit:'0'.repeat(40)})}),/commit_mismatch/);
 assert.throws(()=>run({receipt:signed({repository:'other/repo'})}),/receipt_binding/);
});
