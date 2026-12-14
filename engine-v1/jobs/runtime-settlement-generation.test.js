import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {inspectInterruptedPublication,readPublicationGuard} from '../system-health/runtime-publication-guard.js';
import { prepareImmutableGeneration,activateImmutableGeneration,readPinnedImmutableGeneration,verifyImmutableGeneration } from './runtime-immutable-generation.js';
import { prepareSettlementRevision,activateSettlementRevision,verifyCompletedSettlementRevision,inspectSettlementPublicationOrder,finalizeCompletedInterruptedSettlement,resumePartialInterruptedSettlement } from './runtime-settlement-generation.js';
const day='2026-11-12',ref='a'.repeat(40),settlementRef='c'.repeat(40),hash='b'.repeat(64);
async function env(fn){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'aiml-v35l-'));
 const stage=path.join(root,'source');
 await fs.mkdir(path.join(stage,'runtime'),{recursive:true});
 await fs.writeFile(path.join(stage,'manifest.json'),JSON.stringify({hash,dayKey:day}));
 await fs.writeFile(path.join(stage,'runtime','value-comparison.json'),Buffer.from('{"date":"2026-11-12","status":"OLD"}'));
 try{await fn({root,stage});}finally{await fs.rm(root,{force:true,recursive:true});}
}
async function initial(root,stage){const g=await prepareImmutableGeneration({dataRoot:root,day,ref,manifestHash:hash,sourceDir:stage});await activateImmutableGeneration(root,g);return g;}
const comparison=Buffer.from('{"date":"2026-11-12","status":"WIN"}');
const prepare=(root,extra={})=>prepareSettlementRevision({dataRoot:root,day,settlementRef,comparisonBytes:comparison,...extra});
test('legacy day with no pointer remains legacy, never auto-activates',()=>env(async({root})=>{
 assert.equal(await prepare(root),null);
}));
test('verified settlement revision preserves snapshot ref, day and manifest',()=>env(async({root,stage})=>{
 const old=await initial(root,stage),next=await prepare(root);
 assert.notEqual(old.generation,next.generation);
 assert.equal(next.ref,ref);assert.equal(next.manifestHash,hash);
 assert.equal((await readPinnedImmutableGeneration(root,day)).generation,old.generation);
 assert.equal((await fs.readFile(path.join(next.directory,'runtime','value-comparison.json'))).toString(),comparison.toString());
 const provenance=JSON.parse(await fs.readFile(path.join(next.directory,'runtime','settlement-source.json'),'utf8'));
 assert.equal(provenance.settlementRef,settlementRef);
 assert.equal((await verifyImmutableGeneration(root,day,next.generation)).receipt.ref,ref);
}));
test('activation switches only after caller explicitly invokes it',()=>env(async({root,stage})=>{
 const old=await initial(root,stage),next=await prepare(root);
 await activateSettlementRevision(root,next);
 assert.equal((await readPinnedImmutableGeneration(root,day)).generation,next.generation);
 assert.equal((await fs.readFile(path.join(old.directory,'runtime','value-comparison.json'),'utf8')).includes('OLD'),true);
}));
test('injected pre-prepare failure leaves old pointer unchanged',()=>env(async({root,stage})=>{
 const old=await initial(root,stage);
 await assert.rejects(prepare(root,{faultAt:'before_prepare'}),/injected_before_prepare/);
 assert.equal((await readPinnedImmutableGeneration(root,day)).generation,old.generation);
}));
test('injected post-prepare failure leaves old pointer unchanged',()=>env(async({root,stage})=>{
 const old=await initial(root,stage);
 await assert.rejects(prepare(root,{faultAt:'after_prepare'}),/injected_after_prepare/);
 assert.equal((await readPinnedImmutableGeneration(root,day)).generation,old.generation);
}));
test('corrupt active generation is denied; no legacy fallback',()=>env(async({root,stage})=>{
 const old=await initial(root,stage);
 await fs.writeFile(path.join(old.directory,'runtime','value-comparison.json'),'tampered');
 await assert.rejects(prepare(root),/file_hash_mismatch/);
}));
test('malformed existing pointer is denied; no legacy fallback',()=>env(async({root,stage})=>{
 await initial(root,stage);
 await fs.writeFile(path.join(root,'.snapshot-sync','immutable-generations',day,'current.json'),'not json');
 await assert.rejects(prepare(root),/pointer_missing_or_invalid/);
}));
test('actual settlement writer prepares revision after drain and activates after mutable mirrors',async()=>{
 const source=(await fs.readFile(new URL('./sync-deploy-snapshot-from-github.js',import.meta.url),'utf8')).replace(/\r\n/g,'\n');
 const start=source.indexOf('async function syncValueComparison('),end=source.indexOf('async function syncMultiOdds(',start);
 const body=source.slice(start,end);
 const guard=body.indexOf('const publication = await beginPublication(');
 const drain=body.indexOf('await waitForPublicationReadersToDrain(');
 const prepare=body.indexOf('const settlementRevision = await prepareSettlementRevision(');
 const mirror=body.indexOf('await writeFileAtomic(\n      runtimeTarget,');
 const root=body.indexOf('await writeFileAtomic(\n    target,');
 const activate=body.indexOf('await activateSettlementRevision(');
 const replay=body.indexOf('const completed=await verifyCompletedSettlementRevision(');
 const replayUnlock=body.indexOf('await finishPublication(',replay);
 const unlock=body.indexOf('await finishPublication(',activate);
 assert.ok(replay>drain&&replayUnlock>replay&&replayUnlock<prepare);
 assert.ok(guard>=0&&drain>guard&&prepare>drain&&mirror>prepare&&root>mirror&&activate>root&&unlock>activate);
});


test('settlement replay requires exact source and both served copies without generating a new revision',()=>env(async({root,stage})=>{
 await initial(root,stage);
 const next=await prepare(root);
 await activateSettlementRevision(root,next);
 const embedded=path.join(root,'deploy-snapshots',day,'runtime','value-comparison.json');
 const mirror=path.join(root,'value-comparison',day+'.json');
 const check=(extra={})=>verifyCompletedSettlementRevision({dataRoot:root,day,settlementRef,comparisonBytes:comparison,...extra});
 assert.equal(await check(),null);
 await fs.mkdir(path.dirname(embedded),{recursive:true});
 await fs.mkdir(path.dirname(mirror),{recursive:true});
 await fs.writeFile(embedded,comparison);
 await fs.writeFile(mirror,comparison);
 const versions=path.join(root,'.snapshot-sync','immutable-generations',day,'versions');
 const before=(await fs.readdir(versions)).sort();
 const proved=await check();
 assert.equal(proved.generation,next.generation);
 assert.equal(proved.settlementRef,settlementRef);
 assert.equal(proved.ref,ref);
 assert.deepEqual(await check(),proved);
 assert.deepEqual((await fs.readdir(versions)).sort(),before);
 assert.equal(await check({settlementRef:'d'.repeat(40)}),null);
 assert.equal(await check({comparisonBytes:Buffer.from('{}')}),null);
 await fs.writeFile(mirror,'stale');
 assert.equal(await check(),null);
 await fs.writeFile(mirror,comparison);
 await fs.writeFile(embedded,'stale');
 assert.equal(await check(),null);
 assert.equal((await readPinnedImmutableGeneration(root,day)).generation,next.generation);
}));


test('settlement ordering checks every served copy and denies stale or ambiguous changes',()=>env(async({root})=>{
 const generic=path.join(root,'value-comparison',day+'.json');
 const embedded=path.join(root,'deploy-snapshots',day,'runtime','value-comparison.json');
 await fs.mkdir(path.dirname(generic),{recursive:true});await fs.mkdir(path.dirname(embedded),{recursive:true});
 const bytes=(hour,value)=>Buffer.from(JSON.stringify({date:day,generatedAt:day+'T'+hour+':00:00Z',value}));
 await fs.writeFile(generic,bytes('10',1));await fs.writeFile(embedded,bytes('12',2));
 const check=comparisonBytes=>inspectSettlementPublicationOrder({dataRoot:root,day,comparisonBytes});
 assert.equal(await check(bytes('11',3)),'regression');
 assert.equal(await check(bytes('12',3)),'conflict');
 assert.equal(await check(bytes('13',3)),'admitted');
 assert.equal(await check(Buffer.from('{}')),'unverified');
 assert.deepEqual(await fs.readFile(embedded),bytes('12',2));
}));


test('actual dead settlement owner is finalized only after exact completed generation and mirrors',{skip:process.platform!=='linux',timeout:15000},()=>env(async({root,stage})=>{
 await initial(root,stage);
 const next=await prepare(root);
 const embedded=path.join(root,'deploy-snapshots',day,'runtime','value-comparison.json');
 const mirror=path.join(root,'value-comparison',day+'.json');
 await fs.mkdir(path.dirname(embedded),{recursive:true});await fs.mkdir(path.dirname(mirror),{recursive:true});
 const repo='pierros1402/Ai-MatchLab-ultra-ui-new';
 const url=new URL('../system-health/runtime-publication-guard.js',import.meta.url).href;
 const input={repo,ref:settlementRef,day,mode:'settlement',priorFiles:['value-comparison/'+day+'.json','deploy-snapshots/'+day+'/runtime/value-comparison.json','.snapshot-sync/immutable-generations/'+day+'/current.json']};
 const code='const m=await import(process.argv[1]);const input=JSON.parse(process.argv[3]);const t=await m.beginPublication(process.argv[2],input);await m.recordAuxiliaryPublicationAdmission(process.argv[2],t,{...input,inputs:{"value-comparison.json":Buffer.from(process.argv[4],"base64")}});console.log("READY");setInterval(()=>{},1000);';
 const child=spawn(process.execPath,['--input-type=module','-e',code,url,root,JSON.stringify(input),comparison.toString('base64')],{stdio:['ignore','pipe','pipe']});
 const closed=once(child,'close');
 try{
  await new Promise((resolve,reject)=>{let out='';const timer=setTimeout(()=>reject(Error('settlement child timeout')),5000);child.stdout.on('data',c=>{out+=c;if(out.includes('READY')){clearTimeout(timer);resolve();}});child.once('error',e=>{clearTimeout(timer);reject(e);});child.once('exit',()=>{clearTimeout(timer);reject(Error('settlement child exited'));});});
  await fs.writeFile(embedded,comparison);await fs.writeFile(mirror,comparison);await activateSettlementRevision(root,next);
  child.kill('SIGKILL');assert.equal((await closed)[1],'SIGKILL');
  const expected=inspectInterruptedPublication(root);
  assert.equal(expected.state,'GONE');
  const recover=extra=>finalizeCompletedInterruptedSettlement({dataRoot:root,repo,day,settlementRef,comparisonBytes:comparison,expected,...extra});
  await assert.rejects(recover({comparisonBytes:Buffer.from('{}')}),/receipt_unbound/);
  await fs.writeFile(mirror,'stale');
  await assert.rejects(recover(),/readback_hold/);
  assert.equal(readPublicationGuard(root).pending,true);
  await fs.writeFile(mirror,comparison);
  const completed=await recover();
  assert.equal(completed.generation,next.generation);
  assert.equal(readPublicationGuard(root).pending,false);
  await assert.rejects(recover(),/ticket_hold/);
 }finally{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');await closed;}
}));


test('partial settlement recovery preserves foreign bytes and completes only admitted old/new states',{skip:process.platform!=='linux',timeout:15000},()=>env(async({root,stage})=>{
 const old=await initial(root,stage);
 const embedded=path.join(root,'deploy-snapshots',day,'runtime','value-comparison.json');
 const mirror=path.join(root,'value-comparison',day+'.json');
 const oldBytes=await fs.readFile(path.join(old.directory,'runtime','value-comparison.json'));
 await fs.mkdir(path.dirname(embedded),{recursive:true});await fs.mkdir(path.dirname(mirror),{recursive:true});
 await fs.writeFile(embedded,oldBytes);await fs.writeFile(mirror,oldBytes);
 const repo='pierros1402/Ai-MatchLab-ultra-ui-new';
 const url=new URL('../system-health/runtime-publication-guard.js',import.meta.url).href;
 const input={repo,ref:settlementRef,day,mode:'settlement',priorFiles:['value-comparison/'+day+'.json','deploy-snapshots/'+day+'/runtime/value-comparison.json','.snapshot-sync/immutable-generations/'+day+'/current.json']};
 const code='const m=await import(process.argv[1]);const fs=await import("node:fs/promises");const input=JSON.parse(process.argv[3]);const t=await m.beginPublication(process.argv[2],input);const bytes=Buffer.from(process.argv[4],"base64");await m.recordAuxiliaryPublicationAdmission(process.argv[2],t,{...input,inputs:{"value-comparison.json":bytes}});await fs.writeFile(process.argv[5],bytes);process.kill(process.pid,"SIGKILL");';
 const child=spawn(process.execPath,['--input-type=module','-e',code,url,root,JSON.stringify(input),comparison.toString('base64'),embedded],{stdio:['ignore','pipe','pipe']});
 let err='';child.stderr.on('data',c=>err+=c);
 assert.equal((await once(child,'close'))[1],'SIGKILL',err);
 const expected=inspectInterruptedPublication(root);
 assert.equal(expected.state,'GONE');
 const recover=()=>resumePartialInterruptedSettlement({dataRoot:root,repo,day,settlementRef,comparisonBytes:comparison,expected});
 await fs.writeFile(mirror,'foreign newer or corrupt bytes');
 await assert.rejects(recover(),/partial_readback_hold/);
 assert.equal(await fs.readFile(mirror,'utf8'),'foreign newer or corrupt bytes');
 assert.equal(readPublicationGuard(root).pending,true);
 assert.equal((await readPinnedImmutableGeneration(root,day)).generation,old.generation);
 await fs.writeFile(mirror,oldBytes);
 const result=await recover();
 assert.equal(result.mirrorsWritten,1);
 assert.notEqual(result.generation,old.generation);
 assert.deepEqual(await fs.readFile(mirror),comparison);
 assert.deepEqual(await fs.readFile(embedded),comparison);
 assert.deepEqual(await fs.readFile(path.join(old.directory,'runtime','value-comparison.json')),oldBytes);
 assert.equal(readPublicationGuard(root).pending,false);
 await assert.rejects(recover(),/recovery_ticket_hold/);
}));


import { inspectSettlementOrder } from './sync-deploy-snapshot-from-github.js';
const incomingRef='d'.repeat(40);
async function writeMirrors(root,bytes){
 const files=[path.join(root,'value-comparison',day+'.json'),path.join(root,'deploy-snapshots',day,'runtime','value-comparison.json')];
 for(const file of files){await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,bytes);}
 return files;
}
test('settlement ordering checks the last settlement ref rather than only snapshot ref',()=>env(async({root,stage})=>{
 await initial(root,stage);
 const next=await prepare(root);await activateSettlementRevision(root,next);
 await writeMirrors(root,comparison);
 const args={dataRoot:root,day,ref:incomingRef,repo:'test/repo',comparisonBytes:comparison};
 let calls=0;
 const proof=async(a,b)=>{calls++;assert.equal(a,settlementRef);assert.equal(b,incomingRef);return {status:'ahead',ahead_by:1,behind_by:0,base_commit:{sha:a},merge_base_commit:{sha:a}};};
 assert.equal(await inspectSettlementOrder({...args,compare:proof}),null);assert.equal(calls,1);
 assert.equal(await inspectSettlementOrder({...args,compare:async()=>({status:'behind'})}),'settlement_order_ancestry_unproven');
 assert.equal(await inspectSettlementOrder({...args,compare:async()=>{throw Error('offline');}}),'settlement_order_ancestry_unavailable');
 assert.equal(await inspectSettlementOrder({...args,ref:settlementRef}),null);
 assert.equal(await inspectSettlementOrder({...args,ref:settlementRef,comparisonBytes:Buffer.from('different')}),'settlement_order_same_ref_conflict');
 assert.equal(await inspectSettlementOrder({...args,comparisonBytes:undefined}),'settlement_order_comparison_removal');
 assert.equal((await readPinnedImmutableGeneration(root,day)).generation,next.generation);
}));
test('settlement ordering refuses inconsistent served mirrors',()=>env(async({root,stage})=>{
 await initial(root,stage);
 const bytes=await fs.readFile(path.join(stage,'runtime','value-comparison.json'));
 const files=await writeMirrors(root,bytes);await fs.writeFile(files[0],comparison);
 assert.equal(await inspectSettlementOrder({dataRoot:root,day,ref:incomingRef,repo:'test/repo',comparisonBytes:comparison,compare:async()=>{throw Error('must not compare');}}),'settlement_order_mirror_unbound');
 assert.equal((await fs.readFile(files[0])).toString(),comparison.toString());
}));
test('settlement ordering distinguishes fresh bootstrap from unbound legacy mirror',()=>env(async({root})=>{
 const args={dataRoot:root,day,ref:incomingRef,repo:'test/repo',comparisonBytes:comparison};
 assert.equal(await inspectSettlementOrder(args),null);
 await writeMirrors(root,comparison);
 assert.equal(await inspectSettlementOrder(args),'settlement_order_legacy_witness_required');
}));


import { computeDeploySnapshotManifestHash } from '../core/deploy-snapshot-release-contract.js';
test('legacy mirrors require exact prior immutable comparison and descendant proof',()=>env(async({root})=>{
 const files=await writeMirrors(root,comparison);
 const manifest={ok:true,date:day,counts:{details:0},details:[],generatedAt:'2026-11-12T10:00:00Z'};
 manifest.hash=computeDeploySnapshotManifestHash(manifest);
 await fs.writeFile(path.join(root,'deploy-snapshots',day,'manifest.json'),JSON.stringify(manifest));
 const state={schema:'ai-matchlab.runtime-snapshot-sync.v2',days:{[day]:{ref,manifestHash:manifest.hash,generatedAt:manifest.generatedAt}}};
 await fs.writeFile(path.join(root,'deploy-snapshots','runtime-sync-state.json'),JSON.stringify(state));
 const args={dataRoot:root,day,ref:incomingRef,repo:'test/repo',comparisonBytes:comparison,
  fetchPriorComparison:async previous=>{assert.equal(previous,ref);return comparison;},
  compare:async(a,b)=>{assert.equal(a,ref);assert.equal(b,incomingRef);return {status:'ahead',ahead_by:1,behind_by:0,base_commit:{sha:a},merge_base_commit:{sha:a}};}};
 assert.equal(await inspectSettlementOrder(args),null);
 assert.equal(await inspectSettlementOrder({...args,fetchPriorComparison:async()=>Buffer.from('different')}),'settlement_order_legacy_witness_required');
 assert.equal(await inspectSettlementOrder({...args,fetchPriorComparison:async()=>null}),'settlement_order_legacy_witness_required');
 assert.equal(await inspectSettlementOrder({...args,fetchPriorComparison:async()=>{throw Error('offline');}}),'settlement_order_ancestry_unavailable');
 assert.equal(await inspectSettlementOrder({...args,compare:async()=>({status:'diverged'})}),'settlement_order_ancestry_unproven');
 assert.equal(await inspectSettlementOrder({...args,ref,comparisonBytes:Buffer.from('different')}),'settlement_order_same_ref_conflict');
 assert.equal(await inspectSettlementOrder({...args,comparisonBytes:undefined}),'settlement_order_comparison_removal');
 await fs.writeFile(files[1],'diverged');
 assert.equal(await inspectSettlementOrder(args),'settlement_order_mirror_unbound');
 assert.equal(await fs.readFile(files[0],'utf8'),comparison.toString());
}));


import { persistLegacySettlementWitness } from './sync-deploy-snapshot-from-github.js';
test('successive pointerless settlements retain separate bound settlement ref',()=>env(async({root})=>{
 const files=await writeMirrors(root,comparison);
 const manifest={ok:true,date:day,counts:{details:0},details:[],generatedAt:'2026-11-12T10:00:00Z'};
 manifest.hash=computeDeploySnapshotManifestHash(manifest);
 await fs.writeFile(path.join(root,'deploy-snapshots',day,'manifest.json'),JSON.stringify(manifest));
 const state={schema:'ai-matchlab.runtime-snapshot-sync.v2',days:{[day]:{ref,manifestHash:manifest.hash,generatedAt:manifest.generatedAt}}};
 const stateFile=path.join(root,'deploy-snapshots','runtime-sync-state.json');
 await fs.writeFile(stateFile,JSON.stringify(state));
 const receipt=await persistLegacySettlementWitness({dataRoot:root,day,ref:settlementRef,bytes:comparison});
 assert.equal(receipt.snapshotRef,ref);assert.equal(receipt.settlementRef,settlementRef);
 assert.equal(await fs.readFile(stateFile,'utf8'),JSON.stringify(state));
 const args={dataRoot:root,day,ref:incomingRef,repo:'test/repo',comparisonBytes:Buffer.from('next'),
  fetchPriorComparison:async previous=>{assert.equal(previous,settlementRef);return comparison;},
  compare:async(a,b)=>{assert.equal(a,settlementRef);assert.equal(b,incomingRef);return {status:'ahead',ahead_by:1,behind_by:0,base_commit:{sha:a},merge_base_commit:{sha:a}};}};
 assert.equal(await inspectSettlementOrder(args),null);
 assert.equal(await inspectSettlementOrder({...args,compare:async()=>({status:'behind'})}),'settlement_order_ancestry_unproven');
 const next=Buffer.from('next');
 for(const file of files)await fs.writeFile(file,next);
 assert.equal(await inspectSettlementOrder(args),'settlement_order_legacy_witness_unbound');
 await persistLegacySettlementWitness({dataRoot:root,day,ref:incomingRef,bytes:next});
 assert.equal(await inspectSettlementOrder({...args,ref:incomingRef,comparisonBytes:next,fetchPriorComparison:async previous=>{assert.equal(previous,incomingRef);return next;}}),null);
 assert.equal(await fs.readFile(stateFile,'utf8'),JSON.stringify(state));
 await fs.writeFile(files[0],'tampered');
 await assert.rejects(persistLegacySettlementWitness({dataRoot:root,day,ref:incomingRef,bytes:next}),/legacy_settlement_mirror_unbound/);
}));


test('legacy-to-immutable migration retains receipt and orders both writers by new active ref',()=>env(async({root,stage})=>{
 const files=await writeMirrors(root,comparison);
 const manifest={ok:true,date:day,counts:{details:0},details:[],generatedAt:'2026-11-12T10:00:00Z'};
 manifest.hash=computeDeploySnapshotManifestHash(manifest);
 await fs.writeFile(path.join(root,'deploy-snapshots',day,'manifest.json'),JSON.stringify(manifest));
 const stateFile=path.join(root,'deploy-snapshots','runtime-sync-state.json');
 await fs.writeFile(stateFile,JSON.stringify({schema:'ai-matchlab.runtime-snapshot-sync.v2',days:{[day]:{ref,manifestHash:manifest.hash,generatedAt:manifest.generatedAt}}}));
 await persistLegacySettlementWitness({dataRoot:root,day,ref:settlementRef,bytes:comparison});
 const witnessFile=path.join(root,'.snapshot-sync','legacy-settlement-witnesses',day+'.json');
 const receipt=await fs.readFile(witnessFile);
 const args={dataRoot:root,day,ref:incomingRef,repo:'test/repo',comparisonBytes:comparison,
  fetchPriorComparison:async previous=>{assert.equal(previous,settlementRef);return comparison;},
  compare:async(a,b)=>{assert.equal(a,settlementRef);assert.equal(b,incomingRef);return {status:'ahead',ahead_by:1,behind_by:0,base_commit:{sha:a},merge_base_commit:{sha:a}};}};
 for(const file of files)await fs.unlink(file);
 assert.equal(await inspectSettlementOrder(args),'settlement_order_legacy_witness_unbound');
 await writeMirrors(root,comparison);
 assert.equal(await inspectSettlementOrder(args),null);
 await fs.writeFile(path.join(stage,'manifest.json'),JSON.stringify(manifest));
 await fs.writeFile(path.join(stage,'runtime','value-comparison.json'),comparison);
 const generation=await prepareImmutableGeneration({dataRoot:root,day,ref:incomingRef,manifestHash:manifest.hash,sourceDir:stage});
 await assert.rejects(activateImmutableGeneration(root,generation,{faultAt:'before_pointer'}),/injected_before_pointer/);
 assert.equal(await inspectSettlementOrder(args),null);
 await activateImmutableGeneration(root,generation);
 assert.equal(await inspectSettlementOrder({...args,compare:async()=>{throw Error('same ref must not compare');}}),null);
 const subsequent='e'.repeat(40);
 assert.equal(await inspectSettlementOrder({...args,ref:subsequent,compare:async(a,b)=>{
  assert.equal(a,incomingRef);assert.equal(b,subsequent);
  return {status:'ahead',ahead_by:1,behind_by:0,base_commit:{sha:a},merge_base_commit:{sha:a}};
 }}),null);
 assert.deepEqual(await fs.readFile(witnessFile),receipt);
}));


// Component integration: use real guard, real filesystem mirrors and real
// generation activation. Never use repository data or network in this suite.
import { beginPublication, finishPublication,
 acquirePublicationReadLease, waitForPublicationReadersToDrain } from '../system-health/runtime-publication-guard.js';
for(const boundary of ['before_mirrors','after_embedded','after_both_mirrors','before_pointer','after_pointer','success']){
 test('guarded settlement fault boundary: '+boundary,()=>env(async({root,stage})=>{
  const original=await initial(root,stage);
  const old=await fs.readFile(path.join(stage,'runtime','value-comparison.json'));
  const files=await writeMirrors(root,old);
  const lease=acquirePublicationReadLease(root);
  const ticket=await beginPublication(root,{day,ref:settlementRef,mode:'settlement'});
  assert.equal(readPublicationGuard(root).pending,true);
  await assert.rejects(beginPublication(root,{day,ref:incomingRef,mode:'snapshot'}),/publication_guard_existing_hold/);
  await assert.rejects(waitForPublicationReadersToDrain(root,{timeoutMs:0}),/publication_read_leases_not_drained/);
  lease();
  await waitForPublicationReadersToDrain(root);
  assert.throws(()=>acquirePublicationReadLease(root),/publication_read_guard_active/);
  const next=await prepare(root);
  const run=async()=>{
   if(boundary==='before_mirrors')throw Error('injected_boundary');
   await fs.writeFile(files[1],comparison);
   if(boundary==='after_embedded')throw Error('injected_boundary');
   await fs.writeFile(files[0],comparison);
   if(boundary==='after_both_mirrors')throw Error('injected_boundary');
   await activateSettlementRevision(root,next,boundary==='before_pointer'?{faultAt:'before_pointer'}:{});
   if(boundary==='after_pointer')throw Error('injected_boundary');
   await finishPublication(root,ticket);
  };
  if(boundary==='success')await run();
  else await assert.rejects(run(),/injected_boundary|injected_before_pointer/);
  const active=await readPinnedImmutableGeneration(root,day);
  const switched=['after_pointer','success'].includes(boundary);
  assert.equal(active.generation,switched?next.generation:original.generation);
  assert.deepEqual(await fs.readFile(path.join(original.directory,'runtime','value-comparison.json')),old);
  assert.equal(readPublicationGuard(root).pending,boundary!=='success');
  assert.deepEqual(await fs.readFile(files[1]),boundary==='before_mirrors'?old:comparison);
  assert.deepEqual(await fs.readFile(files[0]),['before_mirrors','after_embedded'].includes(boundary)?old:comparison);
  if(boundary!=='success'){
   assert.throws(()=>acquirePublicationReadLease(root),/publication_read_guard_active/);
   await assert.rejects(beginPublication(root,{day,ref:incomingRef,mode:'snapshot'}),/publication_guard_existing_hold/);
  }else{
   const release=acquirePublicationReadLease(root);release();
   assert.equal(await inspectSettlementOrder({dataRoot:root,day,ref:settlementRef,repo:'test/repo',comparisonBytes:comparison}),null);
  }
 }));
}


// Execute the actual public writer entrypoint inside a disposable copy of
// the source tree. data-root.js derives its root from its own module path,
// so neither the live repository data nor the real GitHub API is touched.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
test('actual comparison writer uses isolated root and rejects stale ref without changing active release', {timeout:120000},()=>env(async({root,stage})=>{
 const project=path.join(root,'project');
 // Materialize the tracked source closure across repository directories,
 // rather than assuming all imports remain inside engine-v1. No data,
 // credentials, Git metadata or installed dependency trees are copied.
 const repository=fileURLToPath(new URL('../../',import.meta.url));
 const inventory=spawnSync('git',['ls-files','-z'],{cwd:repository,encoding:'utf8',maxBuffer:64*1024*1024});
 assert.equal(inventory.status,0,inventory.stderr||inventory.error?.message);
 const selected=inventory.stdout.split('\u0000').filter(name=>
  !name.startsWith('data/')&&!name.startsWith('.')&&
  !name.split('/').some(part=>['node_modules','.git'].includes(part))&&
  /\.(?:[cm]?js|json)$/.test(name)&&!/(?:^|\/)[^/]*(?:secret|credential|token|password)[^/]*$/i.test(name)
 );
 assert.ok(selected.includes('workers/_shared/leagues-coverage.js'));
 assert.ok(selected.includes('workers/_shared/leagues-registry.js'));
 for(const name of selected){
  const source=path.join(repository,name),target=path.join(project,name);
  const stat=await fs.lstat(source);
  assert.ok(stat.isFile()&&!stat.isSymbolicLink(),'nonregular source '+name);
  await fs.mkdir(path.dirname(target),{recursive:true});
  await fs.copyFile(source,target);
 }
 // Resolve already-installed packages through the existing dependency tree;
 // do not install dependencies or copy private data into the isolated root.
 const deps=path.join(repository,'node_modules');
 try{
  if((await fs.stat(deps)).isDirectory())await fs.symlink(deps,path.join(project,'node_modules'),'junction');
 }catch(error){if(error.code!=='ENOENT')throw error;}
 assert.equal(await fs.readFile(path.join(project,'engine-v1','storage','data-root.js'),'utf8'),
  await fs.readFile(path.join(repository,'engine-v1','storage','data-root.js'),'utf8'));
 const dataRoot=path.join(project,'data');
 const payload=Buffer.from(JSON.stringify({ok:true,date:day,plans:{A:{},A2:{},B:{},B2:{}},generatedAt:'2026-11-12T10:00:00Z'}));
 await fs.writeFile(path.join(stage,'runtime','value-comparison.json'),payload);
 const original=await initial(dataRoot,stage);
 const mirrors=await writeMirrors(dataRoot,payload);
 const next=Buffer.from(JSON.stringify({ok:true,date:day,plans:{A:{},A2:{},B:{},B2:{}},generatedAt:'2026-11-12T11:00:00Z'}));
 const run=async(targetRef,body,expectedBase,stale=false)=>{
  const driver=path.join(project,'driver.mjs');
  await fs.writeFile(driver,`
    import assert from 'node:assert/strict';
    import {syncValueComparisonFromGithub} from './engine-v1/jobs/sync-deploy-snapshot-from-github.js';
    const target=${JSON.stringify(targetRef)}, base=${JSON.stringify(expectedBase)};
    let calls=0;
    globalThis.fetch=async input=>{
      const url=String(input);calls++;
      if(url===${JSON.stringify('https://raw.githubusercontent.com/test/repo/'+targetRef+'/data/value-comparison/'+day+'.json')})
        return new Response(Buffer.from(${JSON.stringify(body.toString('base64'))},'base64'));
      if(url==='https://api.github.com/repos/test/repo/commits/'+target)
        return Response.json({sha:target});
      if(url==='https://api.github.com/repos/test/repo/compare/'+base+'...'+target+'?per_page=1')
        return Response.json({status:${JSON.stringify(stale?'behind':'ahead')},ahead_by:1,behind_by:${stale?1:0},base_commit:{sha:base},merge_base_commit:{sha:base}});
      throw Error('unexpected network URL '+url);
    };
    ${stale?
      "await assert.rejects(syncValueComparisonFromGithub("+JSON.stringify(day)+",{repo:'test/repo',ref:target}),/settlement_order_ancestry_unproven/);":
      "const result=await syncValueComparisonFromGithub("+JSON.stringify(day)+",{repo:'test/repo',ref:target});assert.equal(result.ok,true);assert.equal(result.runtimeReleaseWritten,true);"}
    assert.equal(calls,3);
  `);
  const result=spawnSync(process.execPath,[driver],{cwd:project,encoding:'utf8',timeout:45000,maxBuffer:1024*1024});
  assert.equal(result.status,0,result.error?.message||result.stderr||result.stdout);
 };
 await run(settlementRef,next,ref);
 const active=await readPinnedImmutableGeneration(dataRoot,day);
 assert.notEqual(active.generation,original.generation);
 assert.equal(active.ref,ref);
 for(const file of mirrors)assert.deepEqual(await fs.readFile(file),next);
 assert.equal(readPublicationGuard(dataRoot).pending,false);
 await run(ref,payload,settlementRef,true);
 assert.equal((await readPinnedImmutableGeneration(dataRoot,day)).generation,active.generation);
 for(const file of mirrors)assert.deepEqual(await fs.readFile(file),next);
 assert.equal(readPublicationGuard(dataRoot).pending,false);
}));
