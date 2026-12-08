import test from 'node:test';
import assert from 'node:assert/strict';
import {buildThreePlanResearchReport} from './three-plan-research-report.js';
const scope={startDay:'2026-12-07',endDay:'2026-12-08',anchorsByPlan:{}};
test('missing evidence yields explicit unavailable plans, never certified zeros',()=>{
 const r=buildThreePlanResearchReport(scope);
 assert.equal(r.status,'NOT_AVAILABLE');assert.equal(r.calendarDays,2);assert.equal(r.comparisonAvailable,false);
 assert.deepEqual(r.plans.map(p=>p.label),['Plan A','Plan B','Plan C']);
 assert(r.plans.every(p=>p.summary===null&&p.byMarket===null&&p.zeroPicksCertified===false));
 assert.equal(r.publicationAuthorized,false);assert.deepEqual(buildThreePlanResearchReport(scope),r);
});
test('malformed anchor is isolated and does not fabricate the other plans',()=>{
 const r=buildThreePlanResearchReport({...scope,anchorsByPlan:{B:[{day:'2026-12-07',expectedSignature:'invalid'}]}});
 assert.equal(r.status,'HOLD');assert.deepEqual(r.plans.map(p=>p.status),['NOT_AVAILABLE','HOLD','NOT_AVAILABLE']);
 assert(r.plans.every(p=>p.summary===null));assert.equal(r.comparisonAvailable,false);
});
test('invalid range and unknown plan keys are rejected',()=>{
 for(const patch of [{startDay:'2026-02-30'},{endDay:'2026-12-06'},{anchorsByPlan:{D:[]}}])assert.throws(()=>buildThreePlanResearchReport({...scope,...patch}),/abc_report_/);
});
test('pinned but unavailable checkpoint cannot become a zero-pick result',()=>{
 const r=buildThreePlanResearchReport({...scope,anchorsByPlan:{A:[{day:'2026-12-07',expectedSignature:'0'.repeat(64)}]}});
 assert.equal(r.plans[0].status,'HOLD');assert.equal(r.plans[0].summary,null);assert.equal(r.performanceCertified,false);
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {generateKeyPairSync,sign} from 'node:crypto';
import {digest} from './unified-shadow.js';
import {buildMarketSelectedPlanAObservation} from './market-selected-plan-a-observation.js';
import {persistMarketSelectedPlanACandidate} from './market-selected-plan-a-capture-store.js';
import {persistCommonMatchPlanBFromSharedCandidate} from './common-match-plan-b-capture-store.js';
import {persistShadowPlanCFromSharedCandidate} from './shadow-plan-c-capture-store.js';
import {advanceMarketSelectedPlanACheckpoint,readAcceptedMarketSelectedPlanADay} from './market-selected-plan-a-checkpoint-store.js';
import {advanceCommonMatchPlanBCheckpoint,readAcceptedCommonMatchPlanBDay} from './common-match-plan-b-checkpoint-store.js';
import {advanceShadowPlanCCheckpoint,readAcceptedShadowPlanCDay} from './shadow-plan-c-checkpoint-store.js';

function integrated(t){
 const repoRoot=fs.mkdtempSync(path.join(os.tmpdir(),'abc-integrated-'));
 t.after(()=>fs.rmSync(repoRoot,{recursive:true,force:true}));
 const root=path.join(repoRoot,'checkpoints');fs.mkdirSync(root);
 const git=(...args)=>execFileSync('git',['-C',repoRoot,...args],{encoding:'utf8'}).trim();
 git('init','-q');git('config','user.name','Test');git('config','user.email','test@example.invalid');git('config','core.autocrlf','false');git('config','commit.gpgsign','false');
 fs.writeFileSync(path.join(repoRoot,'.gitignore'),'checkpoints/\n');
 const day='2026-12-07',now=day+'T08:00:00Z',kickoffUtc=day+'T18:00:00Z',cid='cid_abc_integrated';
 const fixture={canonicalId:cid,dayKey:day,kickoffUtc,status:'NS',leagueSlug:'eng.1'};
 const row=(market,pick)=>({canonicalMatchId:cid,market,pick,kickoffUtc,score:.8,modelProb:.8});
 const common=row('BTTS','yes'),over=row('OU25','over'),home=row('1X2','home');
 const audit={date:day,ok:true,fixtureUniverse:{count:1,hash:'test'},evaluationAccounting:{complete:true,inputGapFixtures:0}};
 const selections={A:[common],A2:[common,home],B:[common,over],B2:[common,over]};
 const sources=Object.fromEntries(Object.entries(selections).map(([k,picks])=>[k,{plan:{date:day,ok:true,count:picks.length,picks,generatedAt:now},audit}]));
 const commit=time=>{git('add','.');execFileSync('git',['-C',repoRoot,'commit','-qm','synthetic evidence'],{env:{...process.env,GIT_AUTHOR_DATE:time,GIT_COMMITTER_DATE:time}});return git('rev-parse','HEAD');};
 const a=persistMarketSelectedPlanACandidate(path.join(repoRoot,'data'),buildMarketSelectedPlanAObservation({day,now,sources,fixtures:[fixture]}));
 const ah=commit(day+'T08:10:00Z');
 const b=persistCommonMatchPlanBFromSharedCandidate({root:path.join(repoRoot,'data'),sourceFile:a.file,sourceSha256:a.sha256});
 const bh=commit(day+'T08:20:00Z');
 const c=persistShadowPlanCFromSharedCandidate({root:path.join(repoRoot,'data'),sourceFile:a.file,sourceSha256:a.sha256});
 const ch=commit(day+'T08:30:00Z');
 const write=(rel,body)=>{const file=path.join(repoRoot,rel);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(body)+'\n');};
 write('data/canonical-fixtures/'+day+'/test.1.json',{dayKey:day,count:1,fixtures:[{...fixture,status:'FT',scoreHome:1,scoreAway:1}]});
 write('data/final-results/'+day+'/'+cid+'.json',{schema:'ai-matchlab.verified-final-result.v1',date:day,dayKey:day,matchId:cid,verifiedFinalTruth:true,homeScore:1,awayScore:1,generatedAt:day+'T21:00:00Z',kickoffUtc});
 const head=commit(day+'T22:00:00Z');
 const {publicKey,privateKey}=generateKeyPairSync('ed25519');
 const authority={authorityId:'synthetic-authority',keyId:'test-key',publicKeyPem:publicKey.export({type:'spki',format:'pem'}),expectedKeySha256:digest(publicKey.export({type:'spki',format:'der'}))};
 const expectedRepository='test/sandbox';
 const signed=(saved,commit,kind,observedAt)=>{const body={schema:'ai-matchlab.'+kind+'-time-evidence.v1',authorityId:authority.authorityId,keyId:authority.keyId,repository:expectedRepository,commit,repoPath:path.relative(repoRoot,saved.file).split(path.sep).join('/'),sha256:saved.sha256,observedAt};return {...body,signature:sign(null,Buffer.from(JSON.stringify(body)),privateKey).toString('base64')};};
 const ar=signed(a,ah,'market-selected-plan-a',day+'T08:15:00.000Z');
 const br=signed(b,bh,'common-match-plan-b',day+'T08:25:00.000Z');
 const cr=signed(c,ch,'shadow-plan-c',day+'T08:35:00.000Z');
 const anchorsByPlan={},journals={};
 for(const [key,advance,read,receipt] of [['A',advanceMarketSelectedPlanACheckpoint,readAcceptedMarketSelectedPlanADay,ar],['B',advanceCommonMatchPlanBCheckpoint,readAcceptedCommonMatchPlanBDay,br],['C',advanceShadowPlanCCheckpoint,readAcceptedShadowPlanCDay,cr]]){
  const saved=advance({root,repoRoot,day,head,expectedPreviousSignature:null});
  assert.equal(saved.status,'ACCEPTED_CANDIDATE');
  const expectedSignature=saved.checkpoint.checkpointSignature;
  anchorsByPlan[key]={day,expectedSignature,receipts:[receipt],...(key==='A'?{}:{sharedReceipts:[ar]})};
  journals[key]=read({root,repoRoot,day,expectedSignature}).journal;
 }
 const options={root,repoRoot,startDay:day,endDay:day,authority,expectedRepository,anchorsByPlan:Object.fromEntries(Object.entries(anchorsByPlan).map(([k,v])=>[k,[v]]))};
 return {options,journals,git};
}
test('signed shared capture replays three distinct policies and canonical results end to end',t=>{
 const i=integrated(t),r=buildThreePlanResearchReport(i.options);
 assert.equal(r.status,'RESEARCH_ONLY');assert.equal(r.comparisonAvailable,true);
 assert.deepEqual(r.plans.map(p=>[p.summary.picks,p.summary.wins,p.summary.losses]),[[3,1,2],[1,1,0],[2,1,1]]);
 for(const [index,key] of ['A','B','C'].entries()){
  const p=r.plans[index],j=i.journals[key];
  assert.deepEqual(p.summary,j.summary);
  for(const market of ['OU25','BTTS','1X2']){
   const rows=j.picks.filter(x=>x.market===market);
   assert.equal(p.byMarket[market].picks,rows.length);
   assert.equal(p.byMarket[market].wins,rows.filter(x=>x.result==='WIN').length);
   assert.equal(p.byMarket[market].losses,rows.filter(x=>x.result==='LOSS').length);
  }
  assert(j.picks.every(x=>x.finalScore.scoreKey==='1-1'&&x.finalResultProvenance.verifiedFinalTruth===true));
 }
 assert.deepEqual(buildThreePlanResearchReport(i.options),r);
 assert.equal(r.publicationAuthorized,false);assert.equal(r.performanceCertified,false);
 assert.equal(i.git('status','--porcelain'),'');
});
test('missing C signature holds only C and disables comparison without inventing zeros',t=>{
 const i=integrated(t),o=i.options;
 const r=buildThreePlanResearchReport({...o,anchorsByPlan:{...o.anchorsByPlan,C:o.anchorsByPlan.C.map(a=>({...a,receipts:[]}))}});
 assert.equal(r.status,'HOLD');assert.equal(r.comparisonAvailable,false);
 assert.deepEqual(r.plans.map(p=>p.status),['RESEARCH_ONLY','RESEARCH_ONLY','HOLD']);
 assert.equal(r.plans[2].summary,null);assert.equal(r.plans[2].byMarket,null);
 assert.equal(r.plans[0].summary.wins,1);assert.equal(r.plans[1].summary.wins,1);
});

import {buildThreePlanResearchDataset} from './three-plan-research-report-dataset.js';
test('dataset binds every exported row to accepted chronology and canonical result, with deduplicated truth',t=>{
 const i=integrated(t),d=buildThreePlanResearchDataset(i.options);
 assert.equal(d.status,'RESEARCH_ONLY');assert.equal(d.publicationAuthorized,false);
 assert.deepEqual(d.plans.map(p=>p.picks.length),[3,1,2]);
 assert.equal(d.matchResults.length,1);
 for(const p of d.plans)for(const r of p.picks){
  assert.equal(r.terminalStatus,'FT');assert.equal(r.finalScore.scoreKey,'1-1');
  assert.equal(r.finalResultProvenance.verifiedFinalTruth,true);
  assert.match(r.timeEvidenceSignature,/^[a-f0-9]{64}$/);
 }
 assert.deepEqual(buildThreePlanResearchDataset(i.options),d);
 assert.equal(i.git('status','--porcelain'),'');
});
test('held plans export null picks, not an apparently empty successful day',t=>{
 const i=integrated(t),o=i.options;
 const d=buildThreePlanResearchDataset({...o,anchorsByPlan:{...o.anchorsByPlan,C:[]}});
 assert.equal(d.comparisonAvailable,false);assert.equal(d.plans[2].picks,null);assert.equal(d.plans[2].summary,null);
 assert.equal(d.plans[0].picks.length,3);assert.equal(d.plans[1].picks.length,1);
});
