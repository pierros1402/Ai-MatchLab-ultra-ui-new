import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildMarketSelectedPlanAObservation } from './market-selected-plan-a-observation.js';
import { persistMarketSelectedPlanACandidate } from './market-selected-plan-a-capture-store.js';
import { persistCommonMatchPlanBFromSharedCandidate } from './common-match-plan-b-capture-store.js';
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
test('journal counts first committed market slot once and ignores later opposing side',t=>{
 const i=setup(t);i.capture(day+'T08:00:00Z','yes');i.commit(day+'T09:00:00Z');
 i.capture(day+'T10:00:00Z','yes');i.commit(day+'T11:00:00Z');
 i.capture(day+'T12:00:00Z','no');const head=i.commit(day+'T13:00:00Z');
 const p=i.project(head);assert.equal(p.count,1);assert.equal(p.summary.wins,1);assert.equal(p.records.length,3);assert.equal(p.publicationAuthorized,false);assert.equal(p.zeroPicksCertified,false);assert.ok(p.conflicts.some(c=>c.reason==='later_opposing_selection_ignored'));assert.deepEqual(i.project(head),p);assert.equal(p.commonMatchCount,1);
});
test('opposing sides first committed together are excluded',t=>{
 const i=setup(t);i.capture(day+'T08:00:00Z','yes');i.capture(day+'T08:01:00Z','no');const p=i.project(i.commit(day+'T09:00:00Z'));
 assert.equal(p.count,0);assert.equal(p.summary.hitRate,null);assert.ok(p.conflicts.some(c=>c.reason==='ambiguous_first_commit_side'));
});
test('mutated committed observation holds entire journal',t=>{
 const i=setup(t),saved=i.capture(day+'T08:00:00Z','yes');i.commit(day+'T09:00:00Z');
 fs.writeFileSync(saved.file,'{}');const p=i.project(i.commit(day+'T10:00:00Z'));
 assert.equal(p.status,'HOLD');assert.equal(p.count,0);assert.equal(p.blocked.length,1);assert.equal(p.zeroPicksCertified,false);
});

test('deleting the only committed capture is a HOLD, not an unavailable or empty day',t=>{
 const i=setup(t),saved=i.capture(day+'T08:00:00Z','yes');const original=i.commit(day+'T09:00:00Z');
 assert.equal(i.project(original).count,1);
 fs.unlinkSync(saved.file);const p=i.project(i.commit(day+'T10:00:00Z'));
 assert.equal(p.status,'HOLD');assert.equal(p.count,0);assert.equal(p.summary,null);
 assert.equal(p.blocked.length,1);assert.equal(p.blocked[0].reason,'historical_capture_missing_from_tree');assert.equal(p.zeroPicksCertified,false);
});
test('deleting one of multiple captures cannot silently improve the daily sample',t=>{
 const i=setup(t),saved=i.capture(day+'T08:00:00Z','no');i.commit(day+'T09:00:00Z');
 i.capture(day+'T10:00:00Z','yes');i.commit(day+'T11:00:00Z');
 fs.unlinkSync(saved.file);const p=i.project(i.commit(day+'T12:00:00Z'));
 assert.equal(p.status,'HOLD');assert.equal(p.count,0);assert.equal(p.records.length,1);
 assert.equal(p.blocked[0].reason,'historical_capture_missing_from_tree');assert.equal(p.summary,null);
});
test('deleted capture restored with identical bytes remains a custody violation',t=>{
 const i=setup(t),saved=i.capture(day+'T08:00:00Z','yes');const bytes=fs.readFileSync(saved.file);
 i.commit(day+'T09:00:00Z');fs.unlinkSync(saved.file);i.commit(day+'T10:00:00Z');
 fs.writeFileSync(saved.file,bytes);const p=i.project(i.commit(day+'T11:00:00Z'));
 assert.equal(p.status,'HOLD');assert.equal(p.count,0);assert.equal(p.blocked.length,1);
});

test('no B evidence is not a certified zero day',t=>{
 const i=setup(t),p=i.project(i.commit(day+'T09:00:00Z'));
 assert.equal(p.status,'NOT_AVAILABLE');assert.equal(p.summary,null);assert.equal(p.commonMatchCount,null);assert.equal(p.zeroPicksCertified,false);
});
