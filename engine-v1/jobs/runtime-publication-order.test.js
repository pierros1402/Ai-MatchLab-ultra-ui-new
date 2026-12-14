import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {publicationOrderRejection,inspectPublicationOrder,isProvenOrderingConflict} from './runtime-publication-order.js';
const day='2026-12-09', manifest={date:day,hash:'a'.repeat(64),generatedAt:day+'T12:00:00Z'};
const latest={date:day,hash:manifest.hash};
for(const [name,overrides,expected] of [
 ['bootstrap',{},null],
 ['same release',{activeLatest:latest,activeManifest:manifest},null],
 ['newer release',{activeManifest:{...manifest,generatedAt:day+'T11:00:00Z'}},null],
 ['older day',{activeLatest:{...latest,date:'2026-12-10'}},'publication_order_latest_day_regression'],
 ['historical day',{promoteLatest:false,activeLatest:{...latest,date:'2026-12-10'}},null],
 ['older manifest',{activeManifest:{...manifest,generatedAt:day+'T13:00:00Z'}},'publication_order_manifest_regression_or_conflict'],
 ['equal time conflict',{activeManifest:{...manifest,hash:'b'.repeat(64)}},'publication_order_manifest_regression_or_conflict'],
 ['null pointer',{activeLatest:null},'publication_order_invalid_active_day'],
 ['invalid date',{activeLatest:{...latest,date:'2026-02-30'}},'publication_order_invalid_active_day'],
 ['unbound same day',{activeLatest:latest},'publication_order_active_pointer_unbound'],
 ['wrong pointer hash',{activeLatest:{...latest,hash:'b'.repeat(64)},activeManifest:manifest},'publication_order_active_pointer_unbound'],
 ['null manifest',{activeManifest:null},'publication_order_invalid_manifest_evidence'],
 ['wrong manifest day',{activeManifest:{...manifest,date:'2026-12-08'}},'publication_order_invalid_manifest_evidence'],
 ['invalid incoming',{manifest:{}},'publication_order_invalid_incoming']
]) test(name,()=>assert.equal(publicationOrderRejection({day,promoteLatest:true,manifest,...overrides}),expected));
test('only proven ordering conflicts permit pre-write guard completion',()=>{
 assert.equal(isProvenOrderingConflict('publication_order_latest_day_regression'),true);
 assert.equal(isProvenOrderingConflict('publication_order_manifest_regression_or_conflict'),true);
 for(const reason of [null,'publication_order_active_pointer_unbound','publication_order_missing_active_manifest','publication_order_invalid_manifest_evidence'])assert.equal(isProvenOrderingConflict(reason),false);
});
test('read-only filesystem inspection distinguishes bootstrap, missing and corrupt evidence',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'aiml-order-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const targetDayDir=path.join(root,'deploy-snapshots',day),args={dataRoot:root,targetDayDir,day,promoteLatest:true,manifest};
 assert.equal(await inspectPublicationOrder(args),null);
 await fs.mkdir(targetDayDir,{recursive:true});
 assert.equal(await inspectPublicationOrder(args),'publication_order_missing_active_manifest');
 await fs.writeFile(path.join(targetDayDir,'manifest.json'),JSON.stringify(manifest));
 await fs.writeFile(path.join(root,'deploy-snapshots','latest.json'),JSON.stringify(latest));
 assert.equal(await inspectPublicationOrder(args),null);
 await fs.writeFile(path.join(root,'deploy-snapshots','latest.json'),'{');
 await assert.rejects(inspectPublicationOrder(args),SyntaxError);
 assert.equal(await fs.readFile(path.join(root,'deploy-snapshots','latest.json'),'utf8'),'{');
});
