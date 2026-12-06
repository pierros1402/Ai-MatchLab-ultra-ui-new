import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {capturePublicationArchive} from './capture-publication-archive.mjs';
function fixture(){
 const day='2026-12-05',sourceCommit='a'.repeat(40),runId='123',attempt='1',stage='publication-coupled-verified';
 const paths=[`data/value-unified/${day}/public-plan.json`,`data/value-comparison/${day}.json`,...['a','a2','b','b2'].map(id=>`data/value-plans/${day}/plan-${id}.json`)];
 const files=paths.map(path=>({path,sha256:'b'.repeat(64)}));
 const identity={schema:'ai-matchlab.history-checkpoint.v1',dayKey:day,stage,runId,attempt,sourceCommit,files,missingBaselineFiles:[]};
 const manifest={...identity,fingerprint:createHash('sha256').update(JSON.stringify(identity)).digest('hex'),purpose:'recovery_evidence_only',publicationApproved:false};
 const archive={ok:true,archiveCommit:'c'.repeat(40),manifestPath:`checkpoints/${day}/${runId}/${attempt}/${stage}/manifest.json`,fileCount:files.length};
 const receipt={ok:true,day,stage:'unified_comparison_verified',publicationAuthorized:false,resumeAuthorized:false,outputs:Object.fromEntries(files.map(f=>[f.path,f.sha256]))};
 const calls=[];
 const options={env:{HISTORY_PRESERVATION_REQUIRED:'1',GITHUB_RUN_ID:runId,GITHUB_RUN_ATTEMPT:attempt},head:()=>sourceCommit,verifyOutputs:()=>{calls.push('outputs');return receipt},preserve:args=>{calls.push('preserve');assert.deepEqual(args,{dayKey:day,stage,runId,attempt});return archive},verifyArchive:args=>{calls.push('verify');assert.deepEqual(args,{ref:archive.archiveCommit,manifestPath:archive.manifestPath});return manifest}};
 return {day,options,calls,receipt};
}
test('uses existing writer and independently verifies immutable locator',()=>{const f=fixture();assert.equal(capturePublicationArchive(f.day,f.options).resumeAuthorized,false);assert.deepEqual(f.calls,['outputs','preserve','verify','outputs'])});
test('disabled history never invokes writer',()=>{const f=fixture();f.options.env.HISTORY_PRESERVATION_REQUIRED='0';assert.equal(capturePublicationArchive(f.day,f.options).enabled,false);assert.deepEqual(f.calls,[])});
test('invalid run context stops before writes',()=>{const f=fixture();delete f.options.env.GITHUB_RUN_ID;assert.throws(()=>capturePublicationArchive(f.day,f.options),/run_context_required/);assert.deepEqual(f.calls,[])});
test('archive failure cannot return success',()=>{const f=fixture();f.options.preserve=()=>{throw Error('archive unavailable')};assert.throws(()=>capturePublicationArchive(f.day,f.options),/archive unavailable/)});
test('source drift after capture is rejected',()=>{const f=fixture();let i=0;f.options.head=()=> (++i===1?'a':'d').repeat(40);assert.throws(()=>capturePublicationArchive(f.day,f.options),/workspace_drift/)});
test('output drift after capture is rejected',()=>{const f=fixture();let i=0;f.options.verifyOutputs=()=>++i===1?f.receipt:{...f.receipt,outputs:{}};assert.throws(()=>capturePublicationArchive(f.day,f.options),/workspace_drift/)});
