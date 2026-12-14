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
