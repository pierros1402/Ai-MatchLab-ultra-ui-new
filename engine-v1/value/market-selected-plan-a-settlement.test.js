import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildMarketSelectedPlanAObservation } from './market-selected-plan-a-observation.js';
import { persistMarketSelectedPlanACandidate } from './market-selected-plan-a-capture-store.js';
import { settleMarketSelectedPlanACandidate } from './market-selected-plan-a-settlement.js';

const day='2026-12-07',now=day+'T08:00:00Z',kickoffUtc=day+'T18:00:00Z',cid='cid_test_20261207';
function setup(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'plan-a-settle-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8',env:{...process.env,GIT_AUTHOR_DATE:day+'T09:00:00Z',GIT_COMMITTER_DATE:day+'T09:00:00Z'}}).trim();
 git('init','-q');git('config','user.name','Test');git('config','user.email','test@example.invalid');git('config','core.autocrlf','false');git('config','commit.gpgsign','false');
 const audit={date:day,ok:true,fixtureUniverse:{count:1,hash:'test'},evaluationAccounting:{complete:true}};
 const row=(market,pick)=>({canonicalMatchId:cid,market,pick,kickoffUtc,score:.7,modelProb:.7});
 const sources=Object.fromEntries(Object.entries({A:[],A2:[row('1X2','HOME')],B:[row('OU25','over'),row('BTTS','yes')],B2:[]}).map(([k,picks])=>[k,{plan:{date:day,ok:true,count:picks.length,picks,generatedAt:now},audit}]));
 const fixture={canonicalId:cid,kickoffUtc,status:'NS'};
 const observation=buildMarketSelectedPlanAObservation({day,now,sources,fixtures:[fixture]});
 const saved=persistMarketSelectedPlanACandidate(path.join(root,'data'),observation);
 const repoPath=path.relative(root,saved.file).split(path.sep).join('/');
 git('add','--',repoPath);git('commit','-qm','original capture');
 const custodyInput={repoRoot:root,head:git('rev-parse','HEAD'),repoPath,expectedSha256:saved.sha256};
 return {observation,custodyInput,canonicalFixtures:[{...fixture,status:'FT',scoreHome:2,scoreAway:1}],verifiedResults:[{matchId:cid,verifiedFinalTruth:true,homeScore:2,awayScore:1,generatedAt:day+'T20:00:00Z'}]};
}
test('candidate settlement recomputes all markets from verified score',t=>{
 const input=setup(t),before=JSON.stringify(input.observation),out=settleMarketSelectedPlanACandidate(input);
 assert.equal(out.summary.wins,3);assert.equal(out.summary.hitRate,1);
 assert.equal(out.publicationAuthorized,false);assert.equal(out.truthStoreBindingCertified,false);
 assert.equal(out.rows.every(x=>x.finalResultProvenance.verifiedFinalTruth===true),true);
 assert.equal(JSON.stringify(input.observation),before);
});
test('loss and win statistics exclude unresolved and void',t=>{
 const input=setup(t);
 input.canonicalFixtures[0].scoreHome=0;input.canonicalFixtures[0].scoreAway=0;
 input.verifiedResults[0].homeScore=0;input.verifiedResults[0].awayScore=0;
 const out=settleMarketSelectedPlanACandidate(input);
 assert.equal(out.summary.losses,3);assert.equal(out.summary.hitRate,0);
 const voided=settleMarketSelectedPlanACandidate({...input,canonicalFixtures:[{canonicalId:cid,kickoffUtc,status:'STATUS_CANCELED'}],verifiedResults:[]});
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
 ]){const out=settleMarketSelectedPlanACandidate(variant);assert.equal(out.summary.unresolved,3);assert.equal(out.summary.hitRate,null);}
});
test('custody bytes mismatch cannot settle',t=>{
 const input=setup(t);
 assert.throws(()=>settleMarketSelectedPlanACandidate({...input,custodyInput:{...input.custodyInput,expectedSha256:'0'.repeat(64)}}),/custody_bytes_mismatch/);
});
