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
import { buildMarketSelectedPlanAPeriod } from './market-selected-plan-a-period.js';
import { readAcceptedMarketSelectedPlanADay } from './market-selected-plan-a-checkpoint-store.js';
function period(i,anchors,startDay=day,endDay=day){return buildMarketSelectedPlanAPeriod({root:path.join(i.root,'checkpoints'),repoRoot:i.root,startDay,endDay,anchors});}
test('period independently replays accepted anchor and aggregates only settled picks',t=>{
 const i=setup(t);i.capture(day+'T08:00:00Z','yes');const h=i.commit(day+'T09:00:00Z');
 const a=advance(i,h,null),anchors=[{day,expectedSignature:a.checkpoint.checkpointSignature}];
 const p=period(i,anchors,day,'2026-12-08');
 assert.equal(p.status,'RESEARCH_ONLY');assert.equal(p.calendarDays,2);assert.equal(p.acceptedDays,1);assert.deepEqual(p.missingDays,['2026-12-08']);assert.equal(p.coverageComplete,false);
 assert.equal(p.summary.picks,1);assert.equal(p.summary.wins,1);assert.equal(p.summary.hitRate,1);assert.equal(p.byMarket.BTTS.wins,1);assert.equal(p.byMarket.OU25.hitRate,null);assert.equal(p.byMarket['1X2'].picks,0);
 assert.equal(p.publicationAuthorized,false);assert.equal(p.performanceCertified,false);assert.deepEqual(period(i,anchors,day,'2026-12-08'),p);
 const read=readAcceptedMarketSelectedPlanADay({root:path.join(i.root,'checkpoints'),repoRoot:i.root,day,expectedSignature:a.checkpoint.checkpointSignature});
 assert.equal(read.journal.reportSignature,a.checkpoint.journalSignature);
});
test('missing anchor never certifies zero and wrong anchor holds statistics',t=>{
 const i=setup(t);const absent=period(i,[]);
 assert.equal(absent.status,'NOT_AVAILABLE');assert.equal(absent.coverageComplete,false);assert.equal(absent.summary.hitRate,null);
 i.capture(day+'T08:00:00Z','yes');const h=i.commit(day+'T09:00:00Z');advance(i,h,null);
 const p=period(i,[{day,expectedSignature:'0'.repeat(64)}]);
 assert.equal(p.status,'HOLD');assert.equal(p.summary,null);assert.equal(p.byMarket,null);assert.equal(p.blockedDays.length,1);
});
test('duplicate, out-of-range and invalid calendar anchors fail closed',t=>{
 const i=setup(t),pin={day,expectedSignature:'a'.repeat(64)};
 assert.throws(()=>period(i,[pin,pin]),/anchor_invalid/);
 assert.throws(()=>period(i,[{...pin,day:'2026-12-08'}]),/anchor_invalid/);
 assert.throws(()=>period(i,[],'2026-02-30','2026-03-01'),/date_invalid/);
});
