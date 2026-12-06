import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {validatePublicationCheckpoints,STAGES} from './publication-checkpoint-validator.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
function fixture(){
 const day='2026-12-05',sourceCommit='a'.repeat(40),inputDigest='b'.repeat(64);
 const contracts=Object.fromEntries(STAGES.map(s=>[s,[s+'.json']]));
 const bytes=Object.fromEntries(STAGES.map(s=>[s+'.json',Buffer.from(s)]));
 let previousDigest=null;
 const checkpoints=STAGES.map(stage=>{
  const outputs={[stage+'.json']:hash(bytes[stage+'.json'])};
  const c={schema:'ai-matchlab.publication-checkpoint.v1',day,sourceCommit,inputDigest,stage,previousDigest,outputs};
  previousDigest=hash(JSON.stringify([c.schema,day,sourceCommit,inputDigest,stage,previousDigest,Object.entries(outputs)]));
  return c;
 });
 return {day,sourceCommit,inputDigest,contracts,checkpoints,readBytes:p=>bytes[p],bytes};
}
test('complete evidence never authorizes publication',()=>{const r=validatePublicationCheckpoints(fixture());assert.deepEqual(r.reusableStages,STAGES);assert.equal(r.nextStage,null);assert.equal(r.publicationAuthorized,false);});
test('missing checkpoint retains only verified prefix',()=>{const f=fixture();f.checkpoints.pop();const r=validatePublicationCheckpoints(f);assert.deepEqual(r.reusableStages,STAGES.slice(0,2));assert.equal(r.nextStage,'finalization');});
for(const [name,mutate,index] of [
 ['wrong day',f=>f.checkpoints[0].day='2026-12-04',0],
 ['wrong source',f=>f.sourceCommit='c'.repeat(40),0],
 ['changed inputs',f=>f.inputDigest='d'.repeat(64),0],
 ['changed output',f=>f.bytes['comparison.json']=Buffer.from('changed'),1],
 ['broken dependency chain',f=>f.checkpoints[1].previousDigest='e'.repeat(64),1],
 ['extra output',f=>f.checkpoints[0].outputs['extra.json']='a'.repeat(64),0],
 ['forged authority',f=>f.checkpoints[0].publicationAuthorized=true,0],
 ['missing output',f=>delete f.bytes['comparison.json'],1],
 ['invalid calendar day',f=>f.day='2026-02-30',0],
 ['path traversal',f=>f.contracts.unified=['../x'],0],
 ['duplicate output ownership',f=>f.contracts.comparison=f.contracts.unified,0],
 ['reordered stages',f=>f.checkpoints.reverse(),0],
 ['unreadable output',f=>f.readBytes=()=>{throw Error('missing');},0]
]){
 test(name,()=>{const f=fixture();mutate(f);const r=validatePublicationCheckpoints(f);assert.deepEqual(r.reusableStages,STAGES.slice(0,index));assert.equal(r.nextStage,STAGES[index]);assert.equal(r.publicationAuthorized,false);});
}
