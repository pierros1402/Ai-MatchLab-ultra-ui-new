import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {digest} from './unified-shadow.js';
import {buildMarketSelectedPlanAObservation} from './market-selected-plan-a-observation.js';
import {projectCommonMatchPlanBFromCapture} from './common-match-plan-b.js';
import {projectShadowPlanCFromCapture} from './shadow-plan-c.js';
import {buildThreePlanProspectiveCustody} from './three-plan-prospective-custody.js';
const day='2026-12-07',now=day+'T08:00:00Z',kickoffUtc=day+'T18:00:00Z',cid='cid_test_20261207';
function repo(t,commitTime=day+'T09:00:00Z'){
 const repoRoot=fs.mkdtempSync(path.join(os.tmpdir(),'abc-prospective-custody-'));t.after(()=>fs.rmSync(repoRoot,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',['-C',repoRoot,...args],{encoding:'utf8',env:{...process.env,GIT_AUTHOR_DATE:commitTime,GIT_COMMITTER_DATE:commitTime}}).trim();
 git('init','-q');git('config','user.name','Test');git('config','user.email','test@example.invalid');git('config','core.autocrlf','false');git('config','commit.gpgsign','false');
 const fixture={canonicalMatchId:cid,kickoffUtc,status:'NS',leagueSlug:'test.1',leagueName:'Test League',homeTeam:'Home',awayTeam:'Away'};
 const audit={date:day,ok:true,fixtureUniverse:{count:1,hash:'test'},evaluationAccounting:{complete:true,inputGapFixtures:0}};
 const sources=Object.fromEntries(['A','A2','B','B2'].map(k=>[k,{plan:{date:day,ok:true,count:1,picks:[{canonicalMatchId:cid,market:'BTTS',pick:'yes',kickoffUtc,score:.85,modelProb:.85}],generatedAt:now},audit}]));
 const a=buildMarketSelectedPlanAObservation({day,now,sources,fixtures:[fixture]});
 const observations=[a,projectCommonMatchPlanBFromCapture(a.sourceCapture),projectShadowPlanCFromCapture(a.sourceCapture)];
 const save=(repoPath,o)=>{const file=path.join(repoRoot,repoPath),bytes=Buffer.from(JSON.stringify(o,null,2)+'\n');fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);git('add','--',repoPath);return {repoPath,sha256:digest(bytes)};};
 const anchors=observations.map((o,i)=>save('data/'+['market-selected-plan-a-candidates','common-match-plan-b-candidates','shadow-plan-c-candidates'][i]+'/'+day+'/'+o.observationSignature+'.json',o));
 const fixtureAnchor=save('data/deploy-snapshots/'+day+'/fixtures.json',{ok:true,date:day,count:1,fixtures:[fixture]});
 git('commit','-qm','original immutable observations');
 return {git,args:{repoRoot,head:git('rev-parse','HEAD'),day,anchors,fixtureAnchor}};
}
test('exact committed shared observations yield research-only projection and proofs',t=>{
 const {args}=repo(t),p=buildThreePlanProspectiveCustody(args);
 assert.equal(p.status,'GIT_CUSTODY_VERIFIED_RESEARCH_ONLY');assert.equal(p.proofs.length,3);assert.equal(p.projection.plans.length,3);
 assert.equal(p.publicationAuthorized,false);assert.equal(p.independentTrustedTimestamp,false);
});
test('wrong hashes, missing anchors and cross-day paths hold',t=>{
 const {args}=repo(t);
 for(const x of [{...args,anchors:args.anchors.slice(0,2)},{...args,fixtureAnchor:{...args.fixtureAnchor,sha256:'0'.repeat(64)}},{...args,day:'2026-12-08'},{...args,anchors:[{...args.anchors[0],sha256:'0'.repeat(64)},...args.anchors.slice(1)]}])assert.equal(buildThreePlanProspectiveCustody(x).status,'HOLD');
});
test('late commit is never prospective custody',t=>assert.equal(buildThreePlanProspectiveCustody(repo(t,kickoffUtc).args).status,'HOLD'));
test('mutable checkout ignored; committed mutation even if restored is rejected',t=>{
 const {git,args}=repo(t),rel=args.anchors[1].repoPath,file=path.join(args.repoRoot,rel),original=fs.readFileSync(file);
 fs.writeFileSync(file,'changed');assert.equal(buildThreePlanProspectiveCustody(args).status,'GIT_CUSTODY_VERIFIED_RESEARCH_ONLY');
 git('add','--',rel);git('commit','-qm','mutate');fs.writeFileSync(file,original);git('add','--',rel);git('commit','-qm','restore');
 assert.equal(buildThreePlanProspectiveCustody({...args,head:git('rev-parse','HEAD')}).status,'HOLD');
});

import {buildProspectiveArtifact,runProspectiveArtifact} from '../jobs/build-three-plan-prospective-artifact.mjs';
test('artifact producer is default off and requires explicit write admission',()=>{
 assert.equal(runProspectiveArtifact({env:{},args:['materialize',day]}).status,'DISABLED');
 assert.equal(runProspectiveArtifact({env:{AIML_THREE_PLAN_PROSPECTIVE_PRODUCER_ENABLED:'1'},args:['materialize',day]}).reason,'write_not_authorized');
});
test('committed inventory materializes immutable bytes and resumes idempotently',t=>{
 const {args}=repo(t),outputBase=fs.mkdtempSync(path.join(os.tmpdir(),'abc-artifact-'));t.after(()=>fs.rmSync(outputBase,{recursive:true,force:true}));
 const input={repoRoot:args.repoRoot,head:args.head,day,outputBase};
 const check=buildProspectiveArtifact(input);assert.equal(check.status,'RESEARCH_CANDIDATE');assert.equal(fs.readdirSync(outputBase).length,0);
 const first=buildProspectiveArtifact({...input,materialize:true});assert.equal(first.status,'MATERIALIZED');assert.equal(first.sha256,check.sha256);assert.equal(digest(fs.readFileSync(first.file)),first.sha256);
 assert.equal(buildProspectiveArtifact({...input,materialize:true}).status,'UNCHANGED');
 fs.writeFileSync(first.file,'corrupt');assert.equal(buildProspectiveArtifact({...input,materialize:true}).status,'HOLD');assert.equal(fs.readFileSync(first.file,'utf8'),'corrupt');
});
test('incomplete committed inventory, repository overlap and late capture hold',t=>{
 const {args,git}=repo(t);
 assert.equal(buildProspectiveArtifact({...args,outputBase:args.repoRoot,materialize:true}).reason,'output_scope_overlap');
 git('rm','--',args.anchors[1].repoPath);git('commit','-qm','remove candidate');
 assert.equal(buildProspectiveArtifact({...args,head:git('rev-parse','HEAD')}).reason,'complete_shared_capture_missing');
 assert.equal(buildProspectiveArtifact(repo(t,kickoffUtc).args).status,'HOLD');
});
