import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {runProspectiveRecoveryWithState} from './run-three-plan-prospective-recovery-state.mjs';
function setup(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'abc-recovery-state-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const dirs=['repo','out','state'].map(n=>{const p=path.join(root,n);fs.mkdirSync(p);return fs.realpathSync(p);});
 const env={AIML_THREE_PLAN_PROSPECTIVE_STATE_ENABLED:'1',AIML_THREE_PLAN_PROSPECTIVE_RECOVERY_ENABLED:'1',AIML_THREE_PLAN_PROSPECTIVE_PRODUCER_ENABLED:'1',AIML_THREE_PLAN_PROSPECTIVE_MATERIALIZE_ENABLED:'1',AIML_THREE_PLAN_PROSPECTIVE_START_DAY:'2026-12-01',AIML_THREE_PLAN_PROSPECTIVE_REPO_ROOT:dirs[0],AIML_THREE_PLAN_PROSPECTIVE_OUTPUT_BASE:dirs[1],AIML_THREE_PLAN_PROSPECTIVE_STATE_BASE:dirs[2]};
 return {env,file:path.join(dirs[2],'recovery-state.json')};
}
const today='2026-12-10';
const batch=(cursor,status='HOLD')=>({status:status==='HOLD'?'HOLD':'RECOVERY_BATCH_VERIFIED',operationalDay:today,nextCursor:cursor,results:[{day:today,status,reason:'missing',sha256:'a'.repeat(64),publicationAuthorized:false}],publicationAuthorized:false});
test('default off and incomplete authority do not touch filesystem',()=>{assert.equal(runProspectiveRecoveryWithState({env:{}}).status,'DISABLED');assert.equal(runProspectiveRecoveryWithState({env:{AIML_THREE_PLAN_PROSPECTIVE_STATE_ENABLED:'1'}}).reason,'authority_incomplete');});
test('HOLD batch advances durable rotation and next process resumes',t=>{
 const {env,file}=setup(t);
 const first=runProspectiveRecoveryWithState({env,run:({env:e})=>{assert.equal(e.AIML_THREE_PLAN_PROSPECTIVE_RECOVERY_CURSOR,'2026-12-01');return batch('2026-12-03');}});
 assert.equal(first.status,'HOLD');assert.equal(first.stateCheckpointVerified,true);assert.equal(first.stateSequence,1);
 const second=runProspectiveRecoveryWithState({env,run:({env:e})=>{assert.equal(e.AIML_THREE_PLAN_PROSPECTIVE_RECOVERY_CURSOR,'2026-12-03');return batch('2026-12-05','UNCHANGED');}});
 assert.equal(second.stateSequence,2);assert.equal(JSON.parse(fs.readFileSync(file)).nextCursor,'2026-12-05');
});
test('interruption before state commit preserves old checkpoint',t=>{
 const {env,file}=setup(t);runProspectiveRecoveryWithState({env,run:()=>batch('2026-12-03')});const before=fs.readFileSync(file);
 assert.equal(runProspectiveRecoveryWithState({env,run:()=>{throw Error('interruption');}}).status,'HOLD');assert(fs.readFileSync(file).equals(before));
 assert.equal(runProspectiveRecoveryWithState({env,run:({env:e})=>{assert.equal(e.AIML_THREE_PLAN_PROSPECTIVE_RECOVERY_CURSOR,'2026-12-03');return batch('2026-12-04');}}).stateSequence,2);
});
test('corruption and external cursor override fail closed',t=>{
 const {env,file}=setup(t);runProspectiveRecoveryWithState({env,run:()=>batch('2026-12-03')});fs.writeFileSync(file,'broken');
 assert.equal(runProspectiveRecoveryWithState({env,run:()=>{throw Error('must not run');}}).status,'HOLD');assert.equal(fs.readFileSync(file,'utf8'),'broken');
 assert.equal(runProspectiveRecoveryWithState({env:{...env,AIML_THREE_PLAN_PROSPECTIVE_RECOVERY_CURSOR:'2026-12-02'}}).reason,'state_scope_invalid');
});
test('state cannot overlap repository and invalid batch cannot advance cursor',t=>{
 const {env,file}=setup(t);
 assert.equal(runProspectiveRecoveryWithState({env:{...env,AIML_THREE_PLAN_PROSPECTIVE_STATE_BASE:env.AIML_THREE_PLAN_PROSPECTIVE_REPO_ROOT}}).reason,'state_scope_overlap');
 assert.equal(runProspectiveRecoveryWithState({env,run:()=>({...batch('2026-12-03'),publicationAuthorized:true})}).reason,'state_batch_invalid');assert(!fs.existsSync(file));
});
