import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildMarketSelectedPlanAObservation } from './market-selected-plan-a-observation.js';
import { persistMarketSelectedPlanACandidate } from './market-selected-plan-a-capture-store.js';
import { persistCommonMatchPlanBFromSharedCandidate } from './common-match-plan-b-capture-store.js';
import {advanceCommonMatchPlanBCheckpoint,readAcceptedCommonMatchPlanBDay} from './common-match-plan-b-checkpoint-store.js';
import {buildCommonMatchPlanBTimePeriod} from './common-match-plan-b-period.js';
import { projectCommonMatchPlanBDay } from './common-match-plan-b-day-journal.js';
const day='2026-12-07',kickoffUtc=day+'T18:00:00Z',cid='cid_test_20261207';
function setup(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'plan-a-journal-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
 git('init','-q');git('config','user.name','Test');git('config','user.email','test@example.invalid');git('config','core.autocrlf','false');git('config','commit.gpgsign','false');
 const commit=time=>{git('add','.');execFileSync('git',['-C',root,'commit','-qm','fixture'],{env:{...process.env,GIT_AUTHOR_DATE:time,GIT_COMMITTER_DATE:time}});return git('rev-parse','HEAD');};
 const fixture={canonicalId:cid,dayKey:day,kickoffUtc,status:'NS'};
 const write=(file,body)=>{const target=path.join(root,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,JSON.stringify(body)+'\n');};
 write('data/canonical-fixtures/'+day+'/test.1.json',{dayKey:day,count:1,fixtures:[{...fixture,status:'FT',scoreHome:2,scoreAway:1}]});
 write('data/final-results/'+day+'/'+cid+'.json',{schema:'ai-matchlab.verified-final-result.v1',date:day,dayKey:day,matchId:cid,verifiedFinalTruth:true,homeScore:2,awayScore:1,generatedAt:day+'T21:00:00Z',kickoffUtc});
 const capture=(now,side)=>{
  const audit={date:day,ok:true,fixtureUniverse:{count:1,hash:'test'},evaluationAccounting:{complete:true,inputGapFixtures:0}};
  const row={canonicalMatchId:cid,market:'BTTS',pick:side,kickoffUtc,score:.7,modelProb:.7};
  const sources=Object.fromEntries(['A','A2','B','B2'].map(k=>{const picks=[row];return [k,{plan:{date:day,ok:true,count:picks.length,picks,generatedAt:now},audit}];}));
  const a=persistMarketSelectedPlanACandidate(path.join(root,'data'),buildMarketSelectedPlanAObservation({day,now,sources,fixtures:[fixture]}));
  git('add','--',path.relative(root,a.file));
  execFileSync('git',['-C',root,'commit','-qm','shared A'],{env:{...process.env,GIT_AUTHOR_DATE:now,GIT_COMMITTER_DATE:now}});
  return persistCommonMatchPlanBFromSharedCandidate({root:path.join(root,'data'),sourceFile:a.file,sourceSha256:a.sha256});
 };
 return {root,commit,capture,project:head=>projectCommonMatchPlanBDay({repoRoot:root,head,day})};
}
import {generateKeyPairSync,sign} from 'node:crypto';
import {digest} from './unified-shadow.js';
import {verifyCommonMatchPlanBTimeCheckpoint} from './common-match-plan-b-time-checkpoint.js';
function evidence(t){
 const i=setup(t);i.capture(day+'T08:00:00Z','yes');const head=i.commit(day+'T09:00:00Z');
 const saved=advanceCommonMatchPlanBCheckpoint({root:i.root,repoRoot:i.root,day,head,expectedPreviousSignature:null});
 const expectedSignature=saved.checkpoint.checkpointSignature;
 const journal=readAcceptedCommonMatchPlanBDay({root:i.root,repoRoot:i.root,day,expectedSignature}).journal;
 const {publicKey,privateKey}=generateKeyPairSync('ed25519');
 const authority={authorityId:'synthetic-authority',keyId:'test-key',publicKeyPem:publicKey.export({type:'spki',format:'pem'}),expectedKeySha256:digest(publicKey.export({type:'spki',format:'der'}))};
 const expectedRepository='test/sandbox';
 const signed=(custody,kind,observedAt)=>{const body={schema:'ai-matchlab.'+kind+'-time-evidence.v1',authorityId:authority.authorityId,keyId:authority.keyId,repository:expectedRepository,commit:custody.commit,repoPath:custody.repoPath,sha256:custody.sha256,observedAt};return {...body,signature:sign(null,Buffer.from(JSON.stringify(body)),privateKey).toString('base64')};};
 const r=journal.records[0],receipts=[signed(r.custody,'common-match-plan-b',day+'T09:30:00.000Z')],sharedReceipts=[signed(r.sharedCaptureCustody,'market-selected-plan-a',day+'T08:30:00.000Z')];
 const options={root:i.root,repoRoot:i.root,day,expectedSignature,authority,expectedRepository,receipts,sharedReceipts};
 return {options,r,signed,run:(patch={})=>verifyCommonMatchPlanBTimeCheckpoint({...options,...patch}),period:(patch={})=>buildCommonMatchPlanBTimePeriod({...options,startDay:day,endDay:day,anchors:[{day,expectedSignature,receipts,sharedReceipts}],...patch})};
}
test('B and shared A signed receipt replay binds exact accepted checkpoint',t=>{
 const e=evidence(t),r=e.run();assert.equal(r.status,'PINNED_TIME_EVIDENCE_REPLAYED');assert.equal(r.proofs.length,1);assert.match(r.proofs[0].sharedReceiptSignature,/^[a-f0-9]{64}$/);assert.deepEqual(e.run(),r);
 const p=e.period();assert.equal(p.chronologyCoverageComplete,true);assert.equal(p.summary.wins,1);assert.equal(p.publicationAuthorized,false);assert.equal(p.performanceCertified,false);
});
test('missing either receipt, wrong pin, tampered or late receipt fail closed',t=>{
 const e=evidence(t),o=e.options;
 for(const patch of [{receipts:[]},{sharedReceipts:[]},{authority:{...o.authority,expectedKeySha256:'0'.repeat(64)}},{receipts:[{...o.receipts[0],observedAt:day+'T09:31:00.000Z'}]},{receipts:[e.signed(e.r.custody,'common-match-plan-b',kickoffUtc.replace('Z','.000Z'))]},{sharedReceipts:[e.signed(e.r.sharedCaptureCustody,'market-selected-plan-a',day+'T10:00:00.000Z')]}])assert.equal(e.run(patch).status,'HOLD');
});
test('strict B period suppresses statistics for missing time or calendar evidence',t=>{
 const e=evidence(t),o=e.options;
 for(const patch of [{authority:null},{endDay:'2026-12-08'},{anchors:[{day,expectedSignature:o.expectedSignature,receipts:o.receipts,sharedReceipts:[]}]}]){const p=e.period(patch);assert.equal(p.status,'HOLD');assert.equal(p.summary,null);assert.equal(p.byMarket,null);}
});
