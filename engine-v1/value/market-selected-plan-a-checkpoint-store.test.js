import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildMarketSelectedPlanAObservation } from './market-selected-plan-a-observation.js';
import { persistMarketSelectedPlanACandidate } from './market-selected-plan-a-capture-store.js';
import { projectMarketSelectedPlanADay } from './market-selected-plan-a-day-journal.js';
const day='2026-12-07',kickoffUtc=day+'T18:00:00Z',cid='cid_test_20261207';
function setup(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'plan-a-journal-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
 git('init','-q');fs.writeFileSync(path.join(root,'.gitignore'),'checkpoints/\\n'.replace('\\n','\n'));git('config','user.name','Test');git('config','user.email','test@example.invalid');git('config','core.autocrlf','false');git('config','commit.gpgsign','false');
 const commit=time=>{git('add','.');execFileSync('git',['-C',root,'commit','-qm','fixture'],{env:{...process.env,GIT_AUTHOR_DATE:time,GIT_COMMITTER_DATE:time}});return git('rev-parse','HEAD');};
 const fixture={canonicalId:cid,dayKey:day,kickoffUtc,status:'NS'};
 const write=(file,body)=>{const target=path.join(root,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,JSON.stringify(body)+'\n');};
 write('data/canonical-fixtures/'+day+'/test.1.json',{dayKey:day,count:1,fixtures:[{...fixture,status:'FT',scoreHome:2,scoreAway:1}]});
 write('data/final-results/'+day+'/'+cid+'.json',{schema:'ai-matchlab.verified-final-result.v1',date:day,dayKey:day,matchId:cid,verifiedFinalTruth:true,homeScore:2,awayScore:1,generatedAt:day+'T21:00:00Z',kickoffUtc});
 const capture=(now,side)=>{
  const audit={date:day,ok:true,fixtureUniverse:{count:1,hash:'test'},evaluationAccounting:{complete:true}};
  const row={canonicalMatchId:cid,market:'BTTS',pick:side,kickoffUtc,score:.7,modelProb:.7};
  const sources=Object.fromEntries(['A','A2','B','B2'].map(k=>{const picks=k==='B'?[row]:[];return [k,{plan:{date:day,ok:true,count:picks.length,picks,generatedAt:now},audit}];}));
  return persistMarketSelectedPlanACandidate(path.join(root,'data'),buildMarketSelectedPlanAObservation({day,now,sources,fixtures:[fixture]}));
 };
 return {root,commit,capture,project:head=>projectMarketSelectedPlanADay({repoRoot:root,head,day})};
}
import { advanceMarketSelectedPlanACheckpoint } from './market-selected-plan-a-checkpoint-store.js';
function advance(i,head,expectedPreviousSignature){return advanceMarketSelectedPlanACheckpoint({root:path.join(i.root,'checkpoints'),repoRoot:i.root,day,head,expectedPreviousSignature});}
test('candidate checkpoint chain advances and repeats idempotently with exact anchor',t=>{
 const i=setup(t);i.capture(day+'T08:00:00Z','yes');const h1=i.commit(day+'T09:00:00Z');
 const a=advance(i,h1,null);assert.equal(a.status,'ACCEPTED_CANDIDATE');assert.equal(a.checkpoint.sequence,1);
 assert.equal(advance(i,h1,a.checkpoint.checkpointSignature).status,'UNCHANGED');
 i.capture(day+'T10:00:00Z','yes');const h2=i.commit(day+'T11:00:00Z');
 const b=advance(i,h2,a.checkpoint.checkpointSignature);assert.equal(b.checkpoint.sequence,2);assert.equal(b.checkpoint.previousCheckpointSignature,a.checkpoint.checkpointSignature);assert.equal(b.publicationAuthorized,false);
 assert.throws(()=>advance(i,h2,a.checkpoint.checkpointSignature),/anchor_mismatch/);
});
test('externally pinned checkpoint detects tail deletion',t=>{
 const i=setup(t);i.capture(day+'T08:00:00Z','yes');const h=i.commit(day+'T09:00:00Z');
 const a=advance(i,h,null);fs.unlinkSync(path.join(i.root,'checkpoints','market-selected-plan-a-checkpoints',day,'0000000001.json'));
 assert.throws(()=>advance(i,h,a.checkpoint.checkpointSignature),/anchor_mismatch/);
});
test('changed terminal truth cannot advance accepted checkpoint',t=>{
 const i=setup(t);i.capture(day+'T08:00:00Z','yes');const h1=i.commit(day+'T09:00:00Z');
 const a=advance(i,h1,null);
 const canonical=path.join(i.root,'data/canonical-fixtures',day,'test.1.json'),final=path.join(i.root,'data/final-results',day,cid+'.json');
 const f=JSON.parse(fs.readFileSync(canonical,'utf8'));f.fixtures[0].scoreAway=0;fs.writeFileSync(canonical,JSON.stringify(f));
 const v=JSON.parse(fs.readFileSync(final,'utf8'));v.awayScore=0;fs.writeFileSync(final,JSON.stringify(v));
 const h2=i.commit(day+'T22:00:00Z');
 const result=advance(i,h2,a.checkpoint.checkpointSignature);assert.equal(result.status,'HOLD');
 assert.equal(advance(i,h1,a.checkpoint.checkpointSignature).status,'UNCHANGED');
});
