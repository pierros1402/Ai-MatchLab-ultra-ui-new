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
