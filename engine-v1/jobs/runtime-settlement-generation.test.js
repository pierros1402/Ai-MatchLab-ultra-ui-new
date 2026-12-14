import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { prepareImmutableGeneration,activateImmutableGeneration,readPinnedImmutableGeneration,verifyImmutableGeneration } from './runtime-immutable-generation.js';
import { prepareSettlementRevision,activateSettlementRevision } from './runtime-settlement-generation.js';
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
 const unlock=body.indexOf('await finishPublication(');
 assert.ok(guard>=0&&drain>guard&&prepare>drain&&mirror>prepare&&root>mirror&&activate>root&&unlock>activate);
});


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
import { beginPublication, finishPublication, readPublicationGuard,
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
async function isolatedWriterProject(root){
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
 return project;
}
test('actual comparison writer uses isolated root and rejects stale ref without changing active release', {timeout:120000},()=>env(async({root,stage})=>{
 const project=await isolatedWriterProject(root);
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


test('actual full snapshot writer protects latest day and same-day ancestry in isolated root',{timeout:120000},()=>env(async({root})=>{
 const project=await isolatedWriterProject(root);
 const dataRoot=path.join(project,'data');
 const driver=path.join(project,'snapshot-driver.mjs');
 await fs.writeFile(driver,`
 import assert from 'node:assert/strict';
 import fs from 'node:fs/promises';
 import path from 'node:path';
 import {syncDeploySnapshotFromGithub} from './engine-v1/jobs/sync-deploy-snapshot-from-github.js';
 import {computeDeploySnapshotManifestHash,canonicalBufferSha256} from './engine-v1/core/deploy-snapshot-release-contract.js';
 import {readPinnedImmutableGeneration} from './engine-v1/jobs/runtime-immutable-generation.js';
 import {readPublicationGuard} from './engine-v1/system-health/runtime-publication-guard.js';
 const root=path.join(process.cwd(),'data'), repo='test/repo';
 const day='2026-11-12', earlier='2026-11-11';
 const first='a'.repeat(40), second='b'.repeat(40), stale='c'.repeat(40), historical='d'.repeat(40);
 const encode=x=>Buffer.from(JSON.stringify(x));
 const releases=new Map();
 function add(ref,date,time,tag){
  const files=new Map();
  const base='data/deploy-snapshots/'+date+'/';
  const fixtures=encode({fixtures:[]}),value=encode({picks:[]});
  const manifest={ok:true,date,version:'deploy-snapshot-v2',generatedAt:time,counts:{fixtures:0,valuePicks:0,details:0},details:[],
    fileHashes:{'fixtures.json':canonicalBufferSha256(fixtures),'value.json':canonicalBufferSha256(value)}};
  manifest.hash=computeDeploySnapshotManifestHash(manifest);
  const comparison=encode({ok:true,date,generatedAt:time,plans:{A:{},A2:{},B:{},B2:{}},testTag:tag});
  files.set(base+'manifest.json',encode(manifest));
  files.set(base+'fixtures.json',fixtures);files.set(base+'value.json',value);
  files.set('data/deploy-snapshots/latest.json',encode({date,hash:manifest.hash}));
  files.set('data/value-comparison/'+date+'.json',comparison);
  files.set('data/build-reports/'+date+'.json',encode({dayKey:date}));
  files.set('data/system-health/'+date+'.json',encode({dayKey:date}));
  files.set('data/coverage-readiness/'+date+'.json',encode({dayKey:date,activeCompetitionCompleteness:{schema:'ai-matchlab.active-competition-completeness.v1',proven:false}}));
  files.set('data/foundation-integrity/'+date+'.json',encode({dayKey:date,modelReady:false,publicationReady:false}));
  releases.set(ref,{files,manifest,comparison});
 }
 add(first,day,'2026-11-12T10:00:00Z','initial');
 add(second,day,'2026-11-12T11:00:00Z','descendant');
 add(stale,day,'2026-11-12T12:00:00Z','divergent');
 add(historical,earlier,'2026-11-11T12:00:00Z','older-day');
 const calls=[];
 globalThis.fetch=async input=>{
  const url=String(input);calls.push(url);
  const raw='https://raw.githubusercontent.com/'+repo+'/';
  if(url.startsWith(raw)){
   const tail=url.slice(raw.length),slash=tail.indexOf('/');
   const release=releases.get(tail.slice(0,slash));
   assert.ok(release,'unexpected immutable ref');
   const bytes=release.files.get(tail.slice(slash+1));
   return bytes===undefined?new Response(null,{status:404}):new Response(bytes);
  }
  const api='https://api.github.com/repos/'+repo+'/';
  if(url.startsWith(api+'commits/'))return Response.json({sha:url.slice((api+'commits/').length)});
  if(url.startsWith(api+'compare/')){
   const pair=url.slice((api+'compare/').length).split('?')[0].split('...');
   assert.equal(pair.length,2);
   const [base,target]=pair;
   assert.ok((base===first&&target===second)||(base===second&&target===stale),'unexpected comparison pair');
   return Response.json({status:target===stale?'diverged':'ahead',ahead_by:1,behind_by:target===stale?1:0,base_commit:{sha:base},merge_base_commit:{sha:base}});
  }
  throw Error('unexpected network URL '+url);
 };
 const run=(date,ref)=>syncDeploySnapshotFromGithub(date,{repo,ref});
 const result=await run(day,first);
 assert.equal(result.ok,true);assert.equal(result.latestPromoted,true);
 const initial=await readPinnedImmutableGeneration(root,day);
 assert.equal(initial.ref,first);
 const updated=await run(day,second);
 assert.equal(updated.ok,true);assert.equal(updated.latestPromoted,true);
 const active=await readPinnedImmutableGeneration(root,day);
 assert.equal(active.ref,second);assert.notEqual(active.generation,initial.generation);
 const paths=['deploy-snapshots/latest.json','deploy-snapshots/runtime-sync-state.json','deploy-snapshots/'+day+'/manifest.json','deploy-snapshots/'+day+'/runtime/value-comparison.json','value-comparison/'+day+'.json'];
 const saved=await Promise.all(paths.map(file=>fs.readFile(path.join(root,file))));
 assert.deepEqual(saved[3],releases.get(second).comparison);assert.deepEqual(saved[4],saved[3]);
 assert.equal(JSON.parse(saved[1]).days[day].ref,second);
 assert.equal(readPublicationGuard(root).pending,false);
 await assert.rejects(run(day,stale),/publication_order_ancestry_unproven/);
 await assert.rejects(run(earlier,historical),/publication_order_latest_day_regression/);
 assert.equal((await readPinnedImmutableGeneration(root,day)).generation,active.generation);
 for(let i=0;i<paths.length;i++)assert.deepEqual(await fs.readFile(path.join(root,paths[i])),saved[i]);
 assert.deepEqual(await fs.readFile(path.join(initial.directory,'runtime','value-comparison.json')),releases.get(first).comparison);
 assert.equal(readPublicationGuard(root).pending,false);
 await assert.rejects(fs.stat(path.join(root,'deploy-snapshots',earlier)),{code:'ENOENT'});
 assert.ok(calls.some(url=>url.includes('/compare/'+first+'...'+second)));
 assert.ok(calls.some(url=>url.includes('/compare/'+second+'...'+stale)));
 `);
 const result=spawnSync(process.execPath,[driver],{cwd:project,encoding:'utf8',timeout:45000,maxBuffer:1024*1024});
 assert.equal(result.status,0,result.error?.message||result.stderr||result.stdout);
 assert.equal(readPublicationGuard(dataRoot).pending,false);
}));
