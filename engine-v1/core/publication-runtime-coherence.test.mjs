import test from 'node:test';
import assert from 'node:assert/strict';
import { runtimeCoherent } from './publication-runtime-coherence.mjs';
const day='2026-12-01', hash='a'.repeat(64), ref='b'.repeat(40), gitCommit='c'.repeat(40);
function fixture(){
 const g={ok:true,mode:'PINNED',day,ref,generation:'generation'};
 return [{ok:true,ready:true,gitCommit,latestPublishedDay:day,latestHash:hash,runtimeGenerationReadiness:{...g}},
 {ok:true,gitCommit,latestSnapshot:{date:day,hash},runtimeGenerationReadiness:{...g},runtimeSync:{latestDay:day,latestRef:ref},runtimePublicationConsistency:{verified:true,status:'PASS',day,reasonCodes:[]}}];
}
const check=(a,b)=>runtimeCoherent(JSON.stringify(a),JSON.stringify(b),day,hash);
test('coherent PINNED',()=>assert.equal(check(...fixture()),true));
for(const [name,mutate] of [
 ['legacy',(a,b)=>{a.runtimeGenerationReadiness.mode='LEGACY';b.runtimeGenerationReadiness.mode='LEGACY'}],
 ['hold',(a,b)=>b.runtimePublicationConsistency.status='HOLD'],
 ['missing witness',(a,b)=>delete b.runtimeSync],
 ['wrong ref',(a,b)=>b.runtimeSync.latestRef='d'.repeat(40)],
 ['wrong generation',(a,b)=>b.runtimeGenerationReadiness.generation='other'],
 ['wrong hash',(a,b)=>b.latestSnapshot.hash='e'.repeat(64)],
 ['wrong day',(a,b)=>a.latestPublishedDay='2026-11-30'],
 ['wrong engine',(a,b)=>b.gitCommit='d'.repeat(40)],
 ['not ready',(a,b)=>a.ready=false],
 ['reasons',(a,b)=>b.runtimePublicationConsistency.reasonCodes=['hold']],
 ['missing consistency',(a,b)=>delete b.runtimePublicationConsistency]
]) test(name,()=>{const [a,b]=fixture();mutate(a,b);assert.equal(check(a,b),false)});
test('malformed JSON',()=>assert.equal(runtimeCoherent('{','{}',day,hash),false));
test('null response',()=>assert.equal(runtimeCoherent('null','null',day,hash),false));
