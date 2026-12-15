// Isolated qualification only; not production startup integration.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {prepareImmutableGeneration,activateImmutableGeneration,readPinnedImmutableGeneration,verifyImmutableGeneration} from '../engine-v1/jobs/runtime-immutable-generation.js';
const ref='55fedf3d9c3741ff9a17bfdaf39ac08252fc4aef', day='2026-12-14';
const [phase,root,boot]=process.argv.slice(2);
if(!root || !path.isAbsolute(root) || path.basename(root)!=='AI_MATCHLAB_REBOOT_TEST' || !boot) throw Error('isolated root and boot identity required');
const hash=b=>createHash('sha256').update(b).digest('hex');
const assert=(x,m)=>{if(!x)throw Error(m)};
const json=async f=>JSON.parse(await fs.readFile(f,'utf8'));
const durable=async(f,o)=>{const h=await fs.open(f,'wx');try{await h.writeFile(JSON.stringify(o)+'\n');await h.sync()}finally{await h.close()}};
const dataRoot=path.join(root,'state'), checkpoint=path.join(root,'checkpoint.json'), receipt=path.join(root,'recovery.json');
if(phase==='prepare'){
 await fs.mkdir(root);
 for(const label of ['old','pending']){
  const sourceDir=path.join(root,label);await fs.mkdir(sourceDir);
  const manifestHash=hash(label);
  await durable(path.join(sourceDir,'manifest.json'),{hash:manifestHash});
  await durable(path.join(sourceDir,'payload.json'),{label});
  const p=await prepareImmutableGeneration({dataRoot,day,ref,manifestHash,sourceDir});
  if(label==='old')await activateImmutableGeneration(dataRoot,p);
  else {const old=await readPinnedImmutableGeneration(dataRoot,day);await durable(checkpoint,{ref,day,boot,old:old.generation,pending:{day,ref,manifestHash,generation:p.generation},operationId:hash(ref+day+p.generation)});}
 }
 console.log('PREPARED_FOR_REBOOT');
}else if(phase==='recover'||phase==='verify'){
 const c=await json(checkpoint);assert(c.ref===ref&&c.day===day&&c.boot!==boot,'source or reboot gate');
 assert(c.operationId===hash(ref+day+c.pending.generation),'operation identity');
 const old=await verifyImmutableGeneration(dataRoot,day,c.old);
 const pending=await verifyImmutableGeneration(dataRoot,day,c.pending.generation);
 assert(old.receipt.ref===ref&&pending.receipt.ref===ref&&pending.receipt.manifestHash===c.pending.manifestHash,'receipt binding');
 const versions=path.dirname(pending.directory);
 assert((await fs.readdir(versions)).sort().join(',')===[c.old,c.pending.generation].sort().join(','),'unexpected generation');
 let active=await readPinnedImmutableGeneration(dataRoot,day);
 let previous=null;try{previous=await json(receipt)}catch(e){if(e.code!=='ENOENT')throw e}
 if(previous){assert(previous.operationId===c.operationId&&previous.generation===c.pending.generation&&active.generation===c.pending.generation,'replay mismatch');}
 else{
  assert(phase==='recover','missing automatic recovery receipt');
  assert([c.old,c.pending.generation].includes(active.generation),'unknown active state');
  if(active.generation===c.old)await activateImmutableGeneration(dataRoot,c.pending);
  active=await readPinnedImmutableGeneration(dataRoot,day);
  assert(active.generation===c.pending.generation,'activation failed');
  await durable(receipt,{operationId:c.operationId,generation:active.generation,boot,productionWrites:0});
 }
 console.log(JSON.stringify({status:'PASS_ISOLATED_GENERATION_REBOOT',phase,operationId:c.operationId,boot,active:active.generation,syntheticPayload:true,productionAutonomyQualified:false}));
}else throw Error('unknown phase');
