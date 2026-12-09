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
import {generateKeyPairSync,sign} from 'node:crypto';
import {digest} from './unified-shadow.js';
import {verifyMarketSelectedPlanATimeCheckpoint} from './market-selected-plan-a-time-checkpoint.js';
function evidence(t){
 const i=setup(t),a=i.capture(day+'T08:00:00Z','yes'),h1=i.commit(day+'T09:00:00Z');
 const first=advance(i,h1,null),b=i.capture(day+'T10:00:00Z','yes'),h2=i.commit(day+'T11:00:00Z');
 const second=advance(i,h2,first.checkpoint.checkpointSignature);
 const {publicKey,privateKey}=generateKeyPairSync('ed25519');
 const authority={authorityId:'synthetic-authority',keyId:'test-key',publicKeyPem:publicKey.export({type:'spki',format:'pem'}),expectedKeySha256:digest(publicKey.export({type:'spki',format:'der'}))};
 const expectedRepository='test/sandbox';
 const signed=(saved,commit,observedAt)=>{
  const body={schema:'ai-matchlab.market-selected-plan-a-time-evidence.v1',authorityId:authority.authorityId,keyId:authority.keyId,repository:expectedRepository,commit,repoPath:path.relative(i.root,saved.file).split(path.sep).join('/'),sha256:saved.sha256,observedAt};
  return {...body,signature:sign(null,Buffer.from(JSON.stringify(body)),privateKey).toString('base64')};
 };
 const receipts=[signed(a,h1,day+'T09:30:00.000Z'),signed(b,h2,day+'T11:30:00.000Z')];
 const run=(opts={})=>verifyMarketSelectedPlanATimeCheckpoint({root:path.join(i.root,'checkpoints'),repoRoot:i.root,day,expectedSignature:second.checkpoint.checkpointSignature,authority,expectedRepository,receipts,...opts});
 return {run,receipts,signed,a,b,h1,h2,first,i,second,authority,expectedRepository};
}
import {buildMarketSelectedPlanATimePeriod,buildMarketSelectedPlanAPeriod} from './market-selected-plan-a-period.js';
function period(t){
 const e=evidence(t),{i,second,authority,expectedRepository,receipts}=e;
 const options={root:path.join(i.root,'checkpoints'),repoRoot:i.root,startDay:day,endDay:day,authority,expectedRepository,anchors:[{day,expectedSignature:second.checkpoint.checkpointSignature,receipts}]};
 return {e,options,run:(patch={})=>buildMarketSelectedPlanATimePeriod({...options,...patch})};
}
test('strict period binds chronology and aggregates deduplicated market slots',t=>{
 const {run}=period(t),r=run();
 assert.equal(r.status,'RESEARCH_ONLY');assert.equal(r.chronologyCoverageComplete,true);assert.equal(r.chronologyQualifiedDays,1);
 assert.equal(r.summary.picks,1);assert.equal(r.summary.wins,1);assert.equal(r.summary.hitRate,1);
 assert.equal(r.byMarket.BTTS.wins,1);assert.equal(r.byMarket.OU25.hitRate,null);
 assert.match(r.days[0].timeEvidenceSignature,/^[a-f0-9]{64}$/);
 assert.equal(r.performanceCertified,false);assert.equal(r.publicationAuthorized,false);assert.deepEqual(run(),r);
});
test('strict period suppresses all statistics when receipt or calendar coverage is incomplete',t=>{
 const {run,options}=period(t);
 for(const patch of [{authority:null},{anchors:[{...options.anchors[0],receipts:[]}]},{endDay:'2026-12-08'}]){
  const r=run(patch);assert.equal(r.status,'HOLD');assert.equal(r.summary,null);assert.equal(r.byMarket,null);assert.equal(r.chronologyCoverageComplete,false);
 }
 const absent=run({anchors:[]});assert.equal(absent.status,'NOT_AVAILABLE');assert.equal(absent.summary,null);
});
test('legacy research report remains available without asserting independent chronology',t=>{
 const {options}=period(t),r=buildMarketSelectedPlanAPeriod({...options,anchors:options.anchors.map(({day,expectedSignature})=>({day,expectedSignature}))});
 assert.equal(r.status,'RESEARCH_ONLY');assert.equal(r.summary.wins,1);assert.equal(r.chronologyRequired,undefined);assert.equal(r.performanceCertified,false);
});
