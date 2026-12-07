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
 git('init','-q');git('config','user.name','Test');git('config','user.email','test@example.invalid');git('config','core.autocrlf','false');git('config','commit.gpgsign','false');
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
import { reconcileMarketSelectedPlanATerminalTruth } from './market-selected-plan-a-terminal-reconciliation.js';
function reconcile(i,previousHead,head){return reconcileMarketSelectedPlanATerminalTruth({repoRoot:i.root,day,previousHead,head});}
function revise(i,home,away){
 const canonical=path.join(i.root,'data/canonical-fixtures',day,'test.1.json');
 const final=path.join(i.root,'data/final-results',day,cid+'.json');
 const f=JSON.parse(fs.readFileSync(canonical,'utf8'));Object.assign(f.fixtures[0],{scoreHome:home,scoreAway:away});
 const v=JSON.parse(fs.readFileSync(final,'utf8'));Object.assign(v,{homeScore:home,awayScore:away});
 fs.writeFileSync(canonical,JSON.stringify(f)+'\n');fs.writeFileSync(final,JSON.stringify(v)+'\n');
}
test('unchanged terminal truth permits later unrelated captures without double counting',t=>{
 const i=setup(t);i.capture(day+'T08:00:00Z','yes');const previous=i.commit(day+'T09:00:00Z');
 i.capture(day+'T10:00:00Z','yes');const head=i.commit(day+'T11:00:00Z');
 const r=reconcile(i,previous,head);assert.equal(r.status,'RESEARCH_ONLY');assert.equal(r.journal.summary.wins,1);assert.equal(r.conflicts.length,0);assert.equal(r.publicationAuthorized,false);
});
test('revised verified score holds even if the market outcome is unchanged',t=>{
 const i=setup(t);i.capture(day+'T08:00:00Z','yes');const previous=i.commit(day+'T09:00:00Z');
 revise(i,3,1);const head=i.commit(day+'T22:00:00Z');
 const r=reconcile(i,previous,head);assert.equal(r.status,'HOLD');assert.equal(r.journal,null);assert.equal(r.conflicts.length,1);assert.equal(r.conflicts[0].previous.result,'WIN');assert.equal(r.conflicts[0].current.result,'WIN');
});
test('changed winning result and removed verified truth both hold',t=>{
 const i=setup(t);i.capture(day+'T08:00:00Z','yes');const previous=i.commit(day+'T09:00:00Z');
 revise(i,2,0);const changed=i.commit(day+'T22:00:00Z');
 const r=reconcile(i,previous,changed);assert.equal(r.status,'HOLD');assert.equal(r.conflicts[0].current.result,'LOSS');
 fs.unlinkSync(path.join(i.root,'data/final-results',day,cid+'.json'));const removed=i.commit(day+'T23:00:00Z');
 const q=reconcile(i,previous,removed);assert.equal(q.status,'HOLD');assert.equal(q.conflicts[0].current.result,'UNRESOLVED');
 assert.throws(()=>reconcile(i,removed,previous));
});
