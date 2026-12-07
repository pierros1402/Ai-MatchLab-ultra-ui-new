import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { persistCommonMatchPlanBFromSharedCandidate,readCommonMatchPlanBCandidate } from './common-match-plan-b-capture-store.js';
import { settleCommonMatchPlanBFromGitStores } from './common-match-plan-b-truth-store.js';
import { buildMarketSelectedPlanAObservation } from './market-selected-plan-a-observation.js';
import { persistMarketSelectedPlanACandidate } from './market-selected-plan-a-capture-store.js';
import { settleCommonMatchPlanBCandidate } from './common-match-plan-b-settlement.js';

const day='2026-12-07',now=day+'T08:00:00Z',kickoffUtc=day+'T18:00:00Z',cid='cid_test_20261207';
function setup(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'plan-a-settle-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8',env:{...process.env,GIT_AUTHOR_DATE:day+'T09:00:00Z',GIT_COMMITTER_DATE:day+'T09:00:00Z'}}).trim();
 git('init','-q');git('config','user.name','Test');git('config','user.email','test@example.invalid');git('config','core.autocrlf','false');git('config','commit.gpgsign','false');
 const audit={date:day,ok:true,fixtureUniverse:{count:1,hash:'test'},evaluationAccounting:{complete:true,inputGapFixtures:0}};
 const row=(market,pick)=>({canonicalMatchId:cid,market,pick,kickoffUtc,score:.7,modelProb:.7});
 const agreed=[row('1X2','HOME'),row('OU25','over'),row('BTTS','yes')];
 const sources=Object.fromEntries(Object.entries({A:agreed,A2:agreed,B:agreed,B2:agreed}).map(([k,picks])=>[k,{plan:{date:day,ok:true,count:picks.length,picks,generatedAt:now},audit}]));
 const fixture={canonicalId:cid,kickoffUtc,status:'NS'};
 const aObservation=buildMarketSelectedPlanAObservation({day,now,sources,fixtures:[fixture]});
 const saved=persistMarketSelectedPlanACandidate(path.join(root,'data'),aObservation);
 git('add','--',path.relative(root,saved.file));git('commit','-qm','original A capture');
 const b=persistCommonMatchPlanBFromSharedCandidate({root:path.join(root,'data'),sourceFile:saved.file,sourceSha256:saved.sha256});
 const observation=readCommonMatchPlanBCandidate(b.file,b.sha256);
 const repoPath=path.relative(root,b.file).split(path.sep).join('/');
 git('add','--',repoPath);git('commit','-qm','original B capture');
 const custodyInput={repoRoot:root,head:git('rev-parse','HEAD'),repoPath,expectedSha256:b.sha256};
 return {observation,custodyInput,canonicalFixtures:[{...fixture,status:'FT',scoreHome:2,scoreAway:1}],verifiedResults:[{matchId:cid,verifiedFinalTruth:true,homeScore:2,awayScore:1,generatedAt:day+'T20:00:00Z'}]};
}
test('candidate settlement recomputes all markets from verified score',t=>{
 const input=setup(t),before=JSON.stringify(input.observation),out=settleCommonMatchPlanBCandidate(input);
 assert.equal(out.summary.wins,3);assert.equal(out.summary.hitRate,1);
 assert.equal(out.publicationAuthorized,false);assert.equal(out.truthStoreBindingCertified,false);
 assert.equal(out.rows.every(x=>x.finalResultProvenance.verifiedFinalTruth===true),true);
 assert.equal(JSON.stringify(input.observation),before);
});
test('loss and win statistics exclude unresolved and void',t=>{
 const input=setup(t);
 input.canonicalFixtures[0].scoreHome=0;input.canonicalFixtures[0].scoreAway=0;
 input.verifiedResults[0].homeScore=0;input.verifiedResults[0].awayScore=0;
 const out=settleCommonMatchPlanBCandidate(input);
 assert.equal(out.summary.losses,3);assert.equal(out.summary.hitRate,0);
 const voided=settleCommonMatchPlanBCandidate({...input,canonicalFixtures:[{canonicalId:cid,kickoffUtc,status:'STATUS_CANCELED'}],verifiedResults:[]});
 assert.equal(voided.summary.voids,3);assert.equal(voided.summary.hitRate,null);
});
test('unverified, duplicate, contradictory and premature truth remain unresolved',t=>{
 const input=setup(t);
 for(const variant of [
 {...input,verifiedResults:[]},
 {...input,verifiedResults:[{...input.verifiedResults[0],verifiedFinalTruth:false}]},
 {...input,verifiedResults:[...input.verifiedResults,...input.verifiedResults]},
 {...input,verifiedResults:[{...input.verifiedResults[0],generatedAt:now}]},
 {...input,canonicalFixtures:[{...input.canonicalFixtures[0],scoreHome:5}]},
 {...input,canonicalFixtures:[{...input.canonicalFixtures[0],status:'STATUS_CANCELED'}]},
 {...input,canonicalFixtures:[{...input.canonicalFixtures[0],status:'STATUS_SUSPENDED'}]}
 ]){const out=settleCommonMatchPlanBCandidate(variant);assert.equal(out.summary.unresolved,3);assert.equal(out.summary.hitRate,null);}
});
test('custody bytes mismatch cannot settle',t=>{
 const input=setup(t);
 assert.throws(()=>settleCommonMatchPlanBCandidate({...input,custodyInput:{...input.custodyInput,expectedSha256:'0'.repeat(64)}}),/custody_bytes_mismatch/);
});

test('B authoritative Git settlement ignores runtime truth and detects later capture mutation',t=>{
 const i=setup(t),root=i.custodyInput.repoRoot;
 const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
 const write=(p,v)=>{const file=path.join(root,p);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(v)+'\n');};
 const canonical='data/canonical-fixtures/'+day+'/test.1.json',final='data/final-results/'+day+'/'+cid+'.json';
 write(canonical,{dayKey:day,count:1,fixtures:[{...i.canonicalFixtures[0],dayKey:day}]});
 write(final,{...i.verifiedResults[0],schema:'ai-matchlab.verified-final-result.v1',date:day,dayKey:day});
 git('add','--',canonical,final);git('commit','-qm','authoritative truth');
 const truthHead=git('rev-parse','HEAD');
 write(final,{...i.verifiedResults[0],homeScore:99});
 const out=settleCommonMatchPlanBFromGitStores({...i,truthHead});
 assert.equal(out.report.summary.wins,3);assert.equal(out.truthSource.files.length,2);
 assert.equal(out.sharedCaptureCustody.independentTrustedTimestamp,false);assert.equal(out.publicationAuthorized,false);
 assert.equal(out.report.rows.every(r=>r.terminalStatus==='FT'),true);
 fs.appendFileSync(path.join(root,i.custodyInput.repoPath),' ');
 git('add','--',i.custodyInput.repoPath);git('commit','-qm','mutated B');
 assert.throws(()=>settleCommonMatchPlanBFromGitStores({...i,truthHead:git('rev-parse','HEAD')}),/custody_bytes_mismatch/);
});
