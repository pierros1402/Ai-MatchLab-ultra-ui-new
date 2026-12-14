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

import {runProspectiveRecoveryWithState} from '../jobs/run-three-plan-prospective-recovery-state.mjs';
import {packProspectiveCheckpoint,restoreProspectiveCheckpoint} from '../jobs/three-plan-prospective-checkpoint-store.mjs';
function checkpointFixture(t){
 const {args}=repo(t);
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'abc-portable-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const dirs=Object.fromEntries(['state','out','store','restoreState','restoreOut'].map(k=>{const d=path.join(base,k);fs.mkdirSync(d);return [k,fs.realpathSync(d)];}));
 const env={AIML_THREE_PLAN_PROSPECTIVE_STATE_ENABLED:'1',AIML_THREE_PLAN_PROSPECTIVE_RECOVERY_ENABLED:'1',AIML_THREE_PLAN_PROSPECTIVE_PRODUCER_ENABLED:'1',AIML_THREE_PLAN_PROSPECTIVE_MATERIALIZE_ENABLED:'1',AIML_THREE_PLAN_PROSPECTIVE_START_DAY:day,AIML_THREE_PLAN_PROSPECTIVE_REPO_ROOT:args.repoRoot,AIML_THREE_PLAN_PROSPECTIVE_HEAD:args.head,AIML_THREE_PLAN_PROSPECTIVE_OUTPUT_BASE:dirs.out,AIML_THREE_PLAN_PROSPECTIVE_STATE_BASE:dirs.state};
 const batch=runProspectiveRecoveryWithState({env,clock:()=>new Date(day+'T10:00:00Z')});
 assert.equal(batch.status,'RECOVERY_BATCH_VERIFIED');assert.equal(batch.stateCheckpointVerified,true);
 const packArgs={stateBase:dirs.state,outputBase:dirs.out,storeBase:dirs.store};
 const restoreArgs={stateBase:dirs.restoreState,outputBase:dirs.restoreOut,storeBase:dirs.store};
 return {dirs,env,packArgs,restoreArgs,batch};
}
test('portable checkpoint preserves real committed candidate artifacts and state across fresh worker',t=>{
 const {dirs,env,packArgs,restoreArgs}=checkpointFixture(t);
 const first=packProspectiveCheckpoint(packArgs);
 assert.equal(first.status,'PACKED');assert.equal(first.artifactCount,1);
 assert.equal(packProspectiveCheckpoint(packArgs).status,'UNCHANGED');
 const r=restoreProspectiveCheckpoint({...restoreArgs,manifestSha256:first.manifestSha256});
 assert.equal(r.status,'RESTORED');assert.equal(r.sequence,1);assert.equal(r.artifactCount,1);
 assert(fs.readFileSync(path.join(dirs.state,'recovery-state.json')).equals(fs.readFileSync(path.join(dirs.restoreState,'recovery-state.json'))));
 assert.equal(restoreProspectiveCheckpoint({...restoreArgs,manifestSha256:first.manifestSha256}).status,'UNCHANGED');
 const resumed=runProspectiveRecoveryWithState({env:{...env,AIML_THREE_PLAN_PROSPECTIVE_OUTPUT_BASE:dirs.restoreOut,AIML_THREE_PLAN_PROSPECTIVE_STATE_BASE:dirs.restoreState},clock:()=>new Date(day+'T11:00:00Z')});
 assert.equal(resumed.stateSequence,2);assert.equal(resumed.results[0].status,'UNCHANGED');
});
test('tampered or missing checkpoint object rejected before restore writes',t=>{
 const {dirs,packArgs,restoreArgs,batch}=checkpointFixture(t),p=packProspectiveCheckpoint(packArgs);
 const object=path.join(dirs.store,'object-'+batch.results[0].sha256+'.json');
 const original=fs.readFileSync(object);fs.writeFileSync(object,'tampered');
 assert.throws(()=>restoreProspectiveCheckpoint({...restoreArgs,manifestSha256:p.manifestSha256}),/checkpoint_object_hash_mismatch/);
 assert.equal(fs.readdirSync(dirs.restoreOut).length,0);assert.equal(fs.readdirSync(dirs.restoreState).length,0);
 fs.writeFileSync(object,original);fs.unlinkSync(object);
 assert.throws(()=>restoreProspectiveCheckpoint({...restoreArgs,manifestSha256:p.manifestSha256}),/ENOENT/);
});
test('missing completed artifact blocks manifest and conflicting destination never overwritten',t=>{
 const {dirs,packArgs,restoreArgs,batch}=checkpointFixture(t);
 const file=batch.results[0].file,bytes=fs.readFileSync(file);fs.unlinkSync(file);
 assert.throws(()=>packProspectiveCheckpoint(packArgs),/checkpoint_completed_artifact_missing/);assert.equal(fs.readdirSync(dirs.store).length,0);
 fs.writeFileSync(file,bytes);const p=packProspectiveCheckpoint(packArgs);
 const target=path.join(dirs.restoreOut,path.basename(file));fs.writeFileSync(target,'conflict');
 assert.throws(()=>restoreProspectiveCheckpoint({...restoreArgs,manifestSha256:p.manifestSha256}),/checkpoint_restore_artifact_conflict/);
 assert.equal(fs.readFileSync(target,'utf8'),'conflict');assert.equal(fs.readdirSync(dirs.restoreState).length,0);
});
test('interrupted restore resumes exact artifact subset; different state and absent pin rejected',t=>{
 const {dirs,packArgs,restoreArgs,batch}=checkpointFixture(t),p=packProspectiveCheckpoint(packArgs);
 fs.copyFileSync(batch.results[0].file,path.join(dirs.restoreOut,path.basename(batch.results[0].file)));
 assert.throws(()=>restoreProspectiveCheckpoint(restoreArgs),/checkpoint_manifest_pin_required/);
 const r=restoreProspectiveCheckpoint({...restoreArgs,manifestSha256:p.manifestSha256});
 assert.equal(r.status,'RESTORED');assert.equal(r.artifactsCreated,0);
 const state=path.join(dirs.restoreState,'recovery-state.json');fs.writeFileSync(state,'newer-or-conflicting');
 assert.throws(()=>restoreProspectiveCheckpoint({...restoreArgs,manifestSha256:p.manifestSha256}),/checkpoint_restore_state_conflict/);
 assert.equal(fs.readFileSync(state,'utf8'),'newer-or-conflicting');
});
