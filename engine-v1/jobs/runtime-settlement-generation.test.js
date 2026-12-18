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
 const revalidate=body.indexOf('await revalidateRuntimeOwnerBeforeMutation(');
 const mirror=body.indexOf('await writeFileAtomic(\n      runtimeTarget,');
 const root=body.indexOf('await writeFileAtomic(\n    target,');
 const activate=body.indexOf('await activateSettlementRevision(');
 const unlock=body.indexOf('await finishPublication(');
 assert.ok(guard>=0&&drain>guard&&prepare>drain&&revalidate>prepare&&mirror>revalidate&&root>mirror&&activate>root&&unlock>activate);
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
test('actual three writers revalidate owner after staging and guard, preserving served releases on denial', {timeout:120000},()=>env(async({root,stage})=>{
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
 const run=async(targetRef,body,expectedBase,stale=false,denial=null)=>{
  const driver=path.join(project,'driver.mjs');
  await fs.writeFile(driver,`
    import assert from 'node:assert/strict';
    import {syncValueComparisonFromGithub} from './engine-v1/jobs/sync-deploy-snapshot-from-github.js';
    import {readPublicationGuard} from './engine-v1/system-health/runtime-publication-guard.js';
    import {resolveDataPath} from './engine-v1/storage/data-root.js';
    const target=${JSON.stringify(targetRef)}, base=${JSON.stringify(expectedBase)};
    const rootTree='d'.repeat(40), dataTree='e'.repeat(40), blob='f'.repeat(40);
    const denial=${JSON.stringify(denial)};
    const api='https://api.github.com/repos/test/repo';
    const proofUrls=[api+'/git/commits/'+target,api+'/git/trees/'+rootTree,api+'/git/trees/'+dataTree];
    const mainRef='8'.repeat(40),revokedMain='7'.repeat(40);
    const authorityUrls=[api+'/commits/main',api+'/compare/'+target+'...'+mainRef+'?per_page=1'];
    const calls=[];
    let authorityChecks=0;
    globalThis.fetch=async input=>{
      const url=String(input);calls.push(url);
      if(url===proofUrls[0]){
        if(denial==='rate-limit')return new Response(null,{status:429});
        return Response.json({sha:target,tree:{sha:rootTree}});
      }
      if(url===proofUrls[1])return Response.json({sha:rootTree,truncated:false,tree:[
        {path:'data',type:'tree',mode:'040000',sha:dataTree}
      ]});
      if(url===proofUrls[2])return Response.json({sha:dataTree,truncated:false,tree:[
        ...(denial==='private'?[{path:'fixture-occurrence-admission-lease.json',type:'blob',mode:'100644',sha:blob}]:[])
      ]});
      if(url===authorityUrls[0]){
        authorityChecks++;
        assert.equal(readPublicationGuard(resolveDataPath()).pending,authorityChecks===2);
        if(authorityChecks===2&&denial==='late-rate-limit')return new Response(null,{status:429});
        return Response.json({sha:authorityChecks===2&&denial==='late-off-main'?revokedMain:mainRef});
      }
      if(url===authorityUrls[1]||url===api+'/compare/'+target+'...'+revokedMain+'?per_page=1')
        return Response.json({status:(denial==='off-main'||url===api+'/compare/'+target+'...'+revokedMain+'?per_page=1')?'diverged':'ahead',
        ahead_by:1,behind_by:(denial==='off-main'||url===api+'/compare/'+target+'...'+revokedMain+'?per_page=1')?1:0,base_commit:{sha:target},merge_base_commit:{sha:target}});
      if(url===${JSON.stringify('https://raw.githubusercontent.com/test/repo/'+targetRef+'/data/value-comparison/'+day+'.json')})
        return new Response(Buffer.from(${JSON.stringify(body.toString('base64'))},'base64'));
      if(url==='https://api.github.com/repos/test/repo/commits/'+target)
        return Response.json({sha:target});
      if(url==='https://api.github.com/repos/test/repo/compare/'+base+'...'+target+'?per_page=1')
        return Response.json({status:${JSON.stringify(stale?'behind':'ahead')},ahead_by:1,behind_by:${stale?1:0},base_commit:{sha:base},merge_base_commit:{sha:base}});
      throw Error('unexpected network URL '+url);
    };
    ${denial?
      "await assert.rejects(syncValueComparisonFromGithub("+JSON.stringify(day)+",{repo:'test/repo',ref:target}),/"+(denial==='private'?'OCCURRENCE_RUNTIME_PUBLICATION_HOLD:private_material':['off-main','late-off-main'].includes(denial)?'RUNTIME_OWNER_PUBLICATION_HOLD:not_proven_main_ancestor':denial==='late-rate-limit'?'RUNTIME_OWNER_PUBLICATION_HOLD:main_head_http_429':'OCCURRENCE_RUNTIME_PUBLICATION_HOLD:commit_http_429')+"/);":
      stale?
      "await assert.rejects(syncValueComparisonFromGithub("+JSON.stringify(day)+",{repo:'test/repo',ref:target}),/settlement_order_ancestry_unproven/);":
      "const result=await syncValueComparisonFromGithub("+JSON.stringify(day)+",{repo:'test/repo',ref:target});assert.equal(result.ok,true);assert.equal(result.runtimeReleaseWritten,true);"}
    if(denial==='rate-limit')assert.deepEqual(calls,proofUrls.slice(0,1));
    else if(denial==='private')assert.deepEqual(calls,proofUrls);
    else if(denial==='off-main')assert.deepEqual(calls,[...proofUrls,...authorityUrls]);
    else {
      assert.deepEqual(calls.slice(0,5),[...proofUrls,...authorityUrls]);
      assert.equal(calls.length,${stale?8:denial==="late-rate-limit"?9:10});
      if(!${stale})assert.deepEqual(calls.slice(8),denial==="late-off-main"?[authorityUrls[0],api+"/compare/"+target+"..."+revokedMain+"?per_page=1"]:authorityUrls.slice(0,denial==="late-rate-limit"?1:2));
    }
  `);
  const result=spawnSync(process.execPath,[driver],{cwd:project,env:{...process.env,SNAPSHOT_SYNC_REPO:'test/repo',SNAPSHOT_SYNC_GITHUB_READ_TOKEN:''},encoding:'utf8',timeout:45000,maxBuffer:1024*1024});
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
 // A rejected admission must preserve both public mirrors and the active
 // immutable generation even when the candidate would otherwise be newer.
 for(const denial of ['private','rate-limit','off-main','late-off-main','late-rate-limit']){
  await run('9'.repeat(40),payload,settlementRef,false,denial);
  assert.equal((await readPinnedImmutableGeneration(dataRoot,day)).generation,active.generation);
  for(const file of mirrors)assert.deepEqual(await fs.readFile(file),next);
  assert.equal(readPublicationGuard(dataRoot).pending,false);
 }
 // Exercise actual snapshot and shadow writers using valid, immutable response
 // fixtures. The new owner proof is denied only once a real reader has drained.
 const otherDriver=path.join(project,'other-writers.mjs');
 await fs.writeFile(otherDriver,`
 import assert from 'node:assert/strict';
 import fs from 'node:fs/promises';
 import {syncDeploySnapshotFromGithub} from './engine-v1/jobs/sync-deploy-snapshot-from-github.js';
 import {syncPlanCShadowFromGithub} from './engine-v1/jobs/sync-plan-c-shadow-from-github.js';
 import {canonicalBufferSha256 as sha,computeDeploySnapshotManifestHash} from './engine-v1/core/deploy-snapshot-release-contract.js';
 import {readPublicationGuard,acquirePublicationReadLease,publicationReadLeaseDir} from './engine-v1/system-health/runtime-publication-guard.js';
 import {resolveDataPath} from './engine-v1/storage/data-root.js';
 const day='2026-08-01',repo='test/repo',ref='1'.repeat(40),mainRef='2'.repeat(40),revokedMain='5'.repeat(40),tree='3'.repeat(40),dataTree='4'.repeat(40);
 const root=resolveDataPath(),api='https://api.github.com/repos/'+repo;
 const raw='https://raw.githubusercontent.com/'+repo+'/'+ref+'/data/';
 const buf=value=>Buffer.from(JSON.stringify(value));
 const fixtures=buf({ok:true,fixtures:[{matchId:'m1'}]}),value=buf({ok:true,picks:[]}),detail=buf({ok:true,basic:{matchId:'m1'}});
 const manifest={ok:true,version:'deploy-snapshot-v2',date:day,generatedAt:day+'T09:00:00Z',
  counts:{fixtures:1,valuePicks:0,details:1},files:{fixtures:'fixtures.json',value:'value.json',detailsDir:'details'},
  fileHashes:{'fixtures.json':sha(fixtures),'value.json':sha(value)},
  details:[{file:'m1.json',bytes:detail.length,sha256:sha(detail),hasTravel:false,hasPlayerUsage:false,hasTeamNews:false,hasValue:false}]};
 manifest.hash=computeDeploySnapshotManifestHash(manifest);
 const comparison=buf({ok:true,date:day,plans:{A:{},A2:{},B:{},B2:{}}});
 const shadow=buf({schema:'ai-matchlab.plan-c-shadow-day.v1',ok:true,available:true,mode:'SHADOW',productionEligible:false,
  date:day,generatedAt:day+'T09:00:00Z',sourcePredictionSetHash:'a'.repeat(64),count:0,pickCount:0,entries:[]});
 const audit=buf({schema:'ai-matchlab.plan-c-shadow-build-audit.v1',ok:true,date:day,outputSha256:sha(shadow),count:0,pickCount:0,productionEligible:false});
 const assets=new Map([
  ['deploy-snapshots/'+day+'/manifest.json',buf(manifest)],
  ['deploy-snapshots/'+day+'/fixtures.json',fixtures],['deploy-snapshots/'+day+'/value.json',value],
  ['deploy-snapshots/'+day+'/details/m1.json',detail],['value-comparison/'+day+'.json',comparison],
  ['plan-c-shadow/'+day+'.json',shadow],['plan-c-shadow/_audit/'+day+'.json',audit]
 ]);
 const target=resolveDataPath('deploy-snapshots',day),shadowTarget=resolveDataPath('runtime-releases','plan-c-shadow',day);
 const absent=async(file)=>assert.rejects(fs.stat(file),{code:'ENOENT'});
 for(const [writer,mode,targetDir] of [[syncDeploySnapshotFromGithub,'snapshot',target],[syncPlanCShadowFromGithub,'plan-c-shadow',shadowTarget]]){
  for(const deny of [true,false,true]){
   let checks=0,artifactReads=0;
   const contentFiles=mode==='snapshot'?[
     targetDir+'/manifest.json',targetDir+'/runtime/value-comparison.json',
     resolveDataPath('value-comparison',day+'.json'),resolveDataPath('.snapshot-sync','immutable-generations',day,'current.json')
   ]:[targetDir+'/plan-c-shadow.json',targetDir+'/plan-c-shadow-audit.json',targetDir+'/release.json'];
   const previous=await Promise.all(contentFiles.map(file=>fs.readFile(file).catch(error=>{if(error.code==='ENOENT')return null;throw error;})));
   const release=acquirePublicationReadLease(root);
   let released=false;
   const timer=setInterval(()=>{
    if(readPublicationGuard(root).pending){release();released=true;clearInterval(timer);}
   },5);
   globalThis.fetch=async (input,init)=>{
    const url=String(input);
    if(url===api+'/git/commits/'+ref)return Response.json({sha:ref,tree:{sha:tree}});
    if(url===api+'/git/trees/'+tree)return Response.json({sha:tree,truncated:false,tree:[{path:'data',type:'tree',mode:'040000',sha:dataTree}]});
    if(url===api+'/git/trees/'+dataTree)return Response.json({sha:dataTree,truncated:false,tree:[]});
    if(url===api+'/commits/main'){
     checks++;assert.equal(init.cache,'no-store');
     if(checks===2){
      assert.ok(released);assert.equal(readPublicationGuard(root).mode,mode);
      assert.deepEqual(await fs.readdir(publicationReadLeaseDir(root)),[]);
      assert.ok(artifactReads>0);
     }
     return Response.json({sha:checks===2&&deny?revokedMain:mainRef});
    }
    if(url===api+'/compare/'+ref+'...'+mainRef+'?per_page=1')
     return Response.json({status:'ahead',behind_by:0,ahead_by:1,base_commit:{sha:ref},merge_base_commit:{sha:ref}});
    if(url===api+'/compare/'+ref+'...'+revokedMain+'?per_page=1')
     return Response.json({status:'diverged',behind_by:1,ahead_by:1,base_commit:{sha:ref},merge_base_commit:{sha:ref}});
    if(url.startsWith(raw)){artifactReads++;const bytes=assets.get(url.slice(raw.length));return bytes?new Response(bytes):new Response(null,{status:404});}
    throw Error('unexpected network URL '+url);
   };
   try{
    if(deny){
     await assert.rejects(writer(day,{repo,ref}),/RUNTIME_OWNER_PUBLICATION_HOLD:not_proven_main_ancestor/);
     if(previous.every(v=>v===null))await absent(targetDir);
     for(const [i,file] of contentFiles.entries()){
      if(previous[i]===null)await absent(file);
      else assert.deepEqual(await fs.readFile(file),previous[i]);
     }
    } else assert.equal((await writer(day,{repo,ref})).ok,true);
    assert.equal(checks,2);assert.equal(readPublicationGuard(root).pending,false);
   }finally{clearInterval(timer);if(!released)release();}
  }
 }
 `);
 const otherResult=spawnSync(process.execPath,[otherDriver],{cwd:project,env:{...process.env,SNAPSHOT_SYNC_REPO:'test/repo',SNAPSHOT_SYNC_GITHUB_READ_TOKEN:''},encoding:'utf8',timeout:45000,maxBuffer:1024*1024});
 assert.equal(otherResult.status,0,otherResult.error?.message||otherResult.stderr||otherResult.stdout);

}));

