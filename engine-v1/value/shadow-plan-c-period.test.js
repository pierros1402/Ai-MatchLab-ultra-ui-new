import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildMarketSelectedPlanAObservation } from './market-selected-plan-a-observation.js';
import { persistMarketSelectedPlanACandidate } from './market-selected-plan-a-capture-store.js';
import { persistShadowPlanCFromSharedCandidate } from './shadow-plan-c-capture-store.js';
import {advanceShadowPlanCCheckpoint,readAcceptedShadowPlanCDay} from './shadow-plan-c-checkpoint-store.js';
import {buildShadowPlanCPeriod} from './shadow-plan-c-period.js';
import { projectShadowPlanCDay } from './shadow-plan-c-day-journal.js';
const day='2026-12-07',kickoffUtc=day+'T18:00:00Z',cid='cid_test_20261207';
function setup(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'plan-c-period-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
 git('init','-q');git('config','user.name','Test');git('config','user.email','test@example.invalid');git('config','core.autocrlf','false');git('config','commit.gpgsign','false');
 const commit=time=>{git('add','.');execFileSync('git',['-C',root,'commit','-qm','fixture'],{env:{...process.env,GIT_AUTHOR_DATE:time,GIT_COMMITTER_DATE:time}});return git('rev-parse','HEAD');};
 const fixture={canonicalId:cid,dayKey:day,kickoffUtc,status:'NS'};
 const write=(file,body)=>{const target=path.join(root,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,JSON.stringify(body)+'\n');};
 write('data/canonical-fixtures/'+day+'/test.1.json',{dayKey:day,count:1,fixtures:[{...fixture,status:'FT',scoreHome:2,scoreAway:1}]});
 write('data/final-results/'+day+'/'+cid+'.json',{schema:'ai-matchlab.verified-final-result.v1',date:day,dayKey:day,matchId:cid,verifiedFinalTruth:true,homeScore:2,awayScore:1,generatedAt:day+'T21:00:00Z',kickoffUtc});
 const capture=(now,side)=>{
  const audit={date:day,ok:true,fixtureUniverse:{count:1,hash:'test'},evaluationAccounting:{complete:true,inputGapFixtures:0}};
  const row={canonicalMatchId:cid,market:'BTTS',pick:side,kickoffUtc,score:.8,modelProb:.8};
  const sources=Object.fromEntries(['A','A2','B','B2'].map(k=>{const picks=[row];return [k,{plan:{date:day,ok:true,count:picks.length,picks,generatedAt:now},audit}];}));
  const a=persistMarketSelectedPlanACandidate(path.join(root,'data'),buildMarketSelectedPlanAObservation({day,now,sources,fixtures:[fixture]}));
  git('add','--',path.relative(root,a.file));
  execFileSync('git',['-C',root,'commit','-qm','shared A'],{env:{...process.env,GIT_AUTHOR_DATE:now,GIT_COMMITTER_DATE:now}});
  return persistShadowPlanCFromSharedCandidate({root:path.join(root,'data'),sourceFile:a.file,sourceSha256:a.sha256});
 };
 return {root,commit,capture,project:head=>projectShadowPlanCDay({repoRoot:root,head,day})};
}
test('accepted C checkpoint replays and supplies pinned period counts',t=>{
 const i=setup(t);i.capture(day+'T08:00:00Z','yes');const head=i.commit(day+'T09:00:00Z');
 const scope={root:i.root,repoRoot:i.root,day,head,expectedPreviousSignature:null};
 const saved=advanceShadowPlanCCheckpoint(scope);
 assert.equal(saved.status,'ACCEPTED_CANDIDATE');
 const pin=saved.checkpoint.checkpointSignature;
 const replay=readAcceptedShadowPlanCDay({...scope,expectedSignature:pin});
 assert.equal(replay.journal.summary.wins,1);
 assert.equal(advanceShadowPlanCCheckpoint({...scope,expectedPreviousSignature:pin}).status,'UNCHANGED');
 const report=buildShadowPlanCPeriod({root:i.root,repoRoot:i.root,startDay:day,endDay:day,anchors:[{day,expectedSignature:pin}]});
 assert.equal(report.summary.wins,1);assert.equal(report.byMarket.BTTS.hitRate,1);
 assert.equal(report.independentTrustedTimestamp,false);assert.equal(report.publicationAuthorized,false);
});
test('missing day or wrong anchor suppresses all pooled statistics',t=>{
 const i=setup(t);i.capture(day+'T08:00:00Z','yes');const head=i.commit(day+'T09:00:00Z');
 const pin=advanceShadowPlanCCheckpoint({root:i.root,repoRoot:i.root,day,head,expectedPreviousSignature:null}).checkpoint.checkpointSignature;
 const scope={root:i.root,repoRoot:i.root,startDay:day,endDay:'2026-12-08'};
 const missing=buildShadowPlanCPeriod({...scope,anchors:[{day,expectedSignature:pin}]});
 assert.equal(missing.status,'HOLD');assert.equal(missing.summary,null);assert.deepEqual(missing.missingDays,['2026-12-08']);
 const invalid=buildShadowPlanCPeriod({...scope,endDay:day,anchors:[{day,expectedSignature:'0'.repeat(64)}]});
 assert.equal(invalid.status,'HOLD');assert.equal(invalid.summary,null);assert.equal(invalid.blockedDays.length,1);
});
test('terminal truth correction holds checkpoint without overwriting accepted chain',t=>{
 const i=setup(t);i.capture(day+'T08:00:00Z','yes');const head=i.commit(day+'T09:00:00Z');
 const scope={root:i.root,repoRoot:i.root,day,head,expectedPreviousSignature:null};
 const pin=advanceShadowPlanCCheckpoint(scope).checkpoint.checkpointSignature;
 for(const [rel,edit] of [['data/canonical-fixtures/'+day+'/test.1.json',x=>{x.fixtures[0].scoreAway=0;}],['data/final-results/'+day+'/'+cid+'.json',x=>{x.awayScore=0;}]]){const p=path.join(i.root,rel),x=JSON.parse(fs.readFileSync(p,'utf8'));edit(x);fs.writeFileSync(p,JSON.stringify(x)+'\n');}
 const later=i.commit(day+'T22:00:00Z');
 assert.equal(advanceShadowPlanCCheckpoint({...scope,head:later,expectedPreviousSignature:pin}).status,'HOLD');
 assert.equal(readAcceptedShadowPlanCDay({...scope,expectedSignature:pin}).journal.summary.wins,1);
});

test('tampered checkpoint chain cannot supply period statistics',t=>{
 const i=setup(t);i.capture(day+'T08:00:00Z','yes');const head=i.commit(day+'T09:00:00Z');
 const scope={root:i.root,repoRoot:i.root,day,head,expectedPreviousSignature:null};
 const pin=advanceShadowPlanCCheckpoint(scope).checkpoint.checkpointSignature;
 const file=path.join(i.root,'shadow-plan-c-checkpoints',day,'0000000001.json');
 const bytes=JSON.parse(fs.readFileSync(file,'utf8'));bytes.head='0'.repeat(40);fs.writeFileSync(file,JSON.stringify(bytes));
 const result=buildShadowPlanCPeriod({root:i.root,repoRoot:i.root,startDay:day,endDay:day,anchors:[{day,expectedSignature:pin}]});
 assert.equal(result.status,'HOLD');assert.equal(result.summary,null);assert.equal(result.byMarket,null);
});
test('complete two-day period pools wins and losses rather than averaging daily percentages',t=>{
 const i=setup(t);i.capture(day+'T08:00:00Z','yes');const head=i.commit(day+'T09:00:00Z');
 const first=advanceShadowPlanCCheckpoint({root:i.root,repoRoot:i.root,day,head,expectedPreviousSignature:null}).checkpoint.checkpointSignature;
 const next='2026-12-08',now=next+'T08:00:00Z',kickoffUtc=next+'T18:00:00Z',cid='cid_test_20261208';
 const fixture={canonicalId:cid,dayKey:next,kickoffUtc,status:'NS'};
 const picks=['BTTS','OU25','1X2'].map((market,index)=>({canonicalMatchId:cid,market,pick:['yes','over','home'][index],kickoffUtc,score:.8,modelProb:.8}));
 const audit={date:next,ok:true,fixtureUniverse:{count:1,hash:'test'},evaluationAccounting:{complete:true,inputGapFixtures:0}};
 const sources=Object.fromEntries(['A','A2','B','B2'].map(k=>[k,{plan:{date:next,ok:true,count:picks.length,picks,generatedAt:now},audit}]));
 const write=(rel,body)=>{const file=path.join(i.root,rel);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(body)+'\n');};
 write('data/canonical-fixtures/'+next+'/test.1.json',{dayKey:next,count:1,fixtures:[{...fixture,status:'FT',scoreHome:0,scoreAway:0}]});
 write('data/final-results/'+next+'/'+cid+'.json',{schema:'ai-matchlab.verified-final-result.v1',date:next,dayKey:next,matchId:cid,verifiedFinalTruth:true,homeScore:0,awayScore:0,generatedAt:next+'T21:00:00Z',kickoffUtc});
 const a=persistMarketSelectedPlanACandidate(path.join(i.root,'data'),buildMarketSelectedPlanAObservation({day:next,now,sources,fixtures:[fixture]}));
 i.commit(next+'T08:30:00Z');
 persistShadowPlanCFromSharedCandidate({root:path.join(i.root,'data'),sourceFile:a.file,sourceSha256:a.sha256});
 const later=i.commit(next+'T09:00:00Z');
 const second=advanceShadowPlanCCheckpoint({root:i.root,repoRoot:i.root,day:next,head:later,expectedPreviousSignature:null}).checkpoint.checkpointSignature;
 const r=buildShadowPlanCPeriod({root:i.root,repoRoot:i.root,startDay:day,endDay:next,anchors:[{day,expectedSignature:first},{day:next,expectedSignature:second}]});
 assert.equal(r.status,'RESEARCH_ONLY');assert.equal(r.summary.wins,1);assert.equal(r.summary.losses,3);assert.equal(r.summary.hitRate,.25);assert.equal(r.byMarket.BTTS.hitRate,.5);assert.equal(r.byMarket.OU25.hitRate,0);assert.equal(r.byMarket['1X2'].hitRate,0);
});
