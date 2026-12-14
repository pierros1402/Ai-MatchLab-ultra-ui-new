import test from 'node:test';
import assert from 'node:assert/strict';
import {qualifyHistoryRecoveryBatch} from './qualify-history-recovery-batch.js';
const now=Date.parse('2026-12-14T05:00Z');
const entry=(i,{id='team'+String(i).padStart(3,'0'),slug='eng.1',name='Team '+i,route='team-'+i,deficit=false,kickoff=now+3600000+i*60000}={})=>{
 const fixture={canonicalId:'cid_test_'+i,leagueSlug:slug,kickoffUtc:new Date(kickoff).toISOString()};
 return {fixture,deficit,selection:{targets:[{canonicalId:fixture.canonicalId,leagueSlug:slug,providerTeamId:id,providerTeamSlug:route,team:name,key:slug+'|'+id,kickoffUtc:fixture.kickoffUtc}]}};
};
const opts={canonicalRows:[],finalRows:[],nowFn:()=>now,research:async target=>({status:'REVIEW',documents:[],responseSha256:'a'.repeat(64)}),prepare:async bindings=>({checked:bindings.length})};
test('batch exceeds two teams, preserves remainder and prioritizes deficit',async()=>{
 const q=Array.from({length:10},(_,i)=>entry(i,{deficit:i===9}));const checkpoints=[];
 const r=await qualifyHistoryRecoveryBatch(q,{...opts,limit:6,onCheckpoint:async x=>checkpoints.push(x)});
 assert.equal(r.selected,6);assert.equal(r.receipts.length,6);assert.equal(r.receipts[0].key,'eng.1|team009');assert.equal(r.deferred.length,4);assert.equal(r.prepared.checked,6);assert.equal(checkpoints.length,3);assert.equal(checkpoints[0].deferred.length,8);assert.equal(checkpoints[2].deferred.length,4);assert.equal(r.productionWrites,0);
});
test('identical team route deduplicated and conflicting route held',async()=>{
 const r=await qualifyHistoryRecoveryBatch([entry(0),entry(1,{id:'team000',name:'Team 0',route:'team-0'}),entry(2,{id:'team000',name:'Other team',route:'other-team'}),entry(3)],opts);
 assert.equal(r.selected,1);assert.equal(r.held.length,1);assert.equal(r.receipts[0].key,'eng.1|team003');
});
test('expired target and source error are explicit receipts',async()=>{
 const r=await qualifyHistoryRecoveryBatch([entry(0,{kickoff:now-1}),entry(1)],{...opts,research:async()=>{throw Error('offline')}});
 assert.deepEqual(r.receipts.map(x=>x.status),['HOLD_TARGET_KICKOFF_PASSED','HOLD_SOURCE_EXCEPTION']);assert.equal(r.prepared,null);
});
test('invalid scope and mismatched fixture binding fail closed',async()=>{
 await assert.rejects(qualifyHistoryRecoveryBatch([],{...opts,limit:41}),/INVALID_BATCH_SCOPE/);
 const q=entry(0);q.selection.targets[0].canonicalId='wrong';await assert.rejects(qualifyHistoryRecoveryBatch([q],opts),/INVALID_TARGET_BINDING/);
});

test('resume next batch without repeating completed source calls',async()=>{
 const q=Array.from({length:10},(_,i)=>entry(i));const calls=[];
 const options={...opts,limit:4,research:async target=>{calls.push(target.key);return {status:'REVIEW',documents:[],responseSha256:'a'.repeat(64)};}};
 const first=await qualifyHistoryRecoveryBatch(q,options);
 const second=await qualifyHistoryRecoveryBatch(q,{...options,resume:JSON.parse(JSON.stringify(first.checkpoint))});
 assert.equal(second.previouslyProcessed,4);assert.equal(second.selected,4);assert.equal(second.receipts.length,8);assert.equal(second.deferred.length,2);
 const third=await qualifyHistoryRecoveryBatch(q,{...options,resume:second.checkpoint});
 assert.equal(third.receipts.length,10);assert.equal(third.deferred.length,0);assert.equal(new Set(calls).size,10);assert.equal(calls.length,10);
});
test('resume rejects changed queue, evidence and corrupted checkpoint',async()=>{
 const q=[entry(0),entry(1)];const first=await qualifyHistoryRecoveryBatch(q,{...opts,limit:1});
 await assert.rejects(qualifyHistoryRecoveryBatch([...q,entry(2)],{...opts,resume:first.checkpoint}),/INVALID_RESUME_CHECKPOINT/);
 await assert.rejects(qualifyHistoryRecoveryBatch(q,{...opts,canonicalRows:[{canonicalId:'other'}],resume:first.checkpoint}),/INVALID_RESUME_CHECKPOINT/);
 const corrupted=structuredClone(first.checkpoint);corrupted.receipts[0].status='FAKE';
 await assert.rejects(qualifyHistoryRecoveryBatch(q,{...opts,resume:corrupted}),/INVALID_RESUME_CHECKPOINT/);
});
test('interrupted checkpoint callback resumes completed receipts',async()=>{
 const q=Array.from({length:6},(_,i)=>entry(i));let saved;const calls=[];
 const options={...opts,research:async target=>{calls.push(target.key);return {status:'REVIEW',documents:[],responseSha256:'a'.repeat(64)};}};
 await assert.rejects(qualifyHistoryRecoveryBatch(q,{...options,onCheckpoint:async x=>{saved=x;throw Error('interrupted after checkpoint');}}),/interrupted after checkpoint/);
 const r=await qualifyHistoryRecoveryBatch(q,{...options,resume:saved});
 assert.equal(r.previouslyProcessed,2);assert.equal(r.receipts.length,6);assert.equal(calls.length,6);assert.equal(new Set(calls).size,6);
});
