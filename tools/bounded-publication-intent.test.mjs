import test from 'node:test';
import assert from 'node:assert/strict';
import {computeDeploySnapshotManifestHash,canonicalBufferSha256} from '../engine-v1/core/deploy-snapshot-release-contract.js';
import {intentPath,readRelease,recordIntent,reconcileIntent,validateIntent} from './bounded-publication-intent.mjs';
const day='2026-12-10',sourceSha='a'.repeat(40);
function fixture(generatedAt='2026-12-10T10:00:00Z',value='{}'){
 const root='data/deploy-snapshots/'+day+'/';
 const files=new Map([[root+'fixtures.json',Buffer.from('{}')],[root+'value.json',Buffer.from(value)]]);
 const m={ok:true,date:day,version:'deploy-snapshot-v2',generatedAt,counts:{details:0},details:[],fileHashes:{'fixtures.json':canonicalBufferSha256(files.get(root+'fixtures.json')),'value.json':canonicalBufferSha256(files.get(root+'value.json'))}};
 m.hash=computeDeploySnapshotManifestHash(m);
 files.set(root+'manifest.json',Buffer.from(JSON.stringify(m)));
 const read=p=>{if(!files.has(p))throw Error('missing:'+p);return files.get(p);};
 return {read,m,files,root};
}
test('exact manifest-bound durable intent',()=>{const f=fixture();const p=recordIntent({day,sourceSha,read:f.read});assert.equal(p.manifestHash,f.m.hash);assert.equal(p.state,'PENDING');assert.deepEqual(validateIntent(JSON.parse(JSON.stringify(p)),day),p);});
test('invalid calendar day and source are rejected',()=>{assert.throws(()=>intentPath('2026-02-30'));assert.throws(()=>recordIntent({day,sourceSha:'main',read:fixture().read}));});
test('corrupt payload cannot enter custody',()=>{const f=fixture();f.files.set(f.root+'value.json',Buffer.from('bad'));assert.throws(()=>readRelease(f.read,day),/payload_mismatch/);});
test('unproven ancestry cannot reconcile',()=>{const f=fixture();const intent=recordIntent({day,sourceSha,read:f.read});assert.throws(()=>reconcileIntent({intent,current:readRelease(f.read,day),ancestor:false}),/ancestry/);});
test('unchanged release remains pending, not completed',()=>{const f=fixture();const intent=recordIntent({day,sourceSha,read:f.read});assert.deepEqual(reconcileIntent({intent,current:readRelease(f.read,day),ancestor:true}),{state:'PENDING',superseded:false,manifestHash:f.m.hash,generatedAt:f.m.generatedAt});});
test('newer release supersedes only under proven ancestry',()=>{const f=fixture(),g=fixture('2026-12-10T11:00:00Z','{"new":true}');const intent=recordIntent({day,sourceSha,read:f.read});assert.equal(reconcileIntent({intent,current:readRelease(g.read,day),ancestor:true}).superseded,true);});
test('older release and equal-time conflict are rejected',()=>{const f=fixture();const intent=recordIntent({day,sourceSha,read:f.read});for(const g of [fixture('2026-12-10T09:00:00Z'),fixture(f.m.generatedAt,'{"conflict":true}')]){assert.throws(()=>reconcileIntent({intent,current:readRelease(g.read,day),ancestor:true}),/regression_or_conflict/);assert.throws(()=>recordIntent({day,sourceSha,previous:intent,read:g.read}),/regression_or_conflict/);}});
test('unknown fields and false completion are denied',()=>{const p=recordIntent({day,sourceSha,read:fixture().read});assert.throws(()=>validateIntent({...p,state:'COMPLETED'},day));assert.throws(()=>validateIntent({...p,extra:true},day));});
