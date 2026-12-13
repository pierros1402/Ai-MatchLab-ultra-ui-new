// V3.5L: settlement-only immutable revision, separate from snapshot ref.
// Caller must already own the exclusive publication marker and have drained readers.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { inspectInterruptedPublication, claimCompletedSettlementPublication, claimPartialSettlementPublication, waitForPublicationReadersToDrain, finishPublication } from '../system-health/runtime-publication-guard.js';
import { readPinnedImmutableGeneration, prepareImmutableGeneration, activateImmutableGeneration } from './runtime-immutable-generation.js';
const DAY=/^\d{4}-\d{2}-\d{2}$/;
const REF=/^[a-f0-9]{40}$/;
const sha=b=>createHash('sha256').update(b).digest('hex');
const fail=reason=>{throw new Error(`settlement_generation_${reason}`);};
async function copyVerifiedTree(from,to){
  for(const entry of await fs.readdir(from,{withFileTypes:true})){
    if(entry.name==='.generation-receipt.json')continue;
    if(entry.isSymbolicLink()||(!entry.isFile()&&!entry.isDirectory()))fail('nonregular_source');
    const source=path.join(from,entry.name),target=path.join(to,entry.name);
    if(entry.isDirectory()){await fs.mkdir(target);await copyVerifiedTree(source,target);}
    else await fs.copyFile(source,target,0);
  }
}
export async function prepareSettlementRevision({dataRoot,day,settlementRef,comparisonBytes,faultAt=null}){
  if(typeof dataRoot!=='string'||!path.isAbsolute(dataRoot)||!DAY.test(day)||!REF.test(settlementRef)||
     !Buffer.isBuffer(comparisonBytes))fail('invalid_arguments');
  const pointerFile=path.join(dataRoot,'.snapshot-sync','immutable-generations',day,'current.json');
  try{await fs.lstat(pointerFile);}catch(e){if(e?.code==='ENOENT')return null;throw e;}
  // Verify every byte of the currently active generation BEFORE using it as the next base.
  const pinned=await readPinnedImmutableGeneration(dataRoot,day);
  const stagingHome=path.join(dataRoot,'.snapshot-sync','settlement-stages');
  await fs.mkdir(stagingHome,{recursive:true});
  const stage=await fs.mkdtemp(path.join(stagingHome,`day-${day}-`));
  try{
    await copyVerifiedTree(pinned.directory,stage);
    await fs.mkdir(path.join(stage,'runtime'),{recursive:true});
    await fs.writeFile(path.join(stage,'runtime','value-comparison.json'),comparisonBytes);
    const provenance={schema:'aiml.runtime-settlement-provenance.v35l',day,settlementRef,comparisonSha256:sha(comparisonBytes)};
    await fs.writeFile(path.join(stage,'runtime','settlement-source.json'),JSON.stringify(provenance)+'\n');
    if(faultAt==='before_prepare')fail('injected_before_prepare');
    // Retain original snapshot manifest/ref; settlement source is separately hashed provenance.
    const prepared=await prepareImmutableGeneration({
      dataRoot,day,ref:pinned.ref,manifestHash:pinned.manifestHash,sourceDir:stage
    });
    if(faultAt==='after_prepare')fail('injected_after_prepare');
    return {...prepared,settlementRef,comparisonSha256:provenance.comparisonSha256};
  }finally{await fs.rm(stage,{recursive:true,force:true}).catch(()=>{});}
}
export async function activateSettlementRevision(dataRoot,prepared,options={}){
  if(!prepared||typeof prepared.settlementRef!=='string'||!REF.test(prepared.settlementRef))fail('unprepared_revision');
  return activateImmutableGeneration(dataRoot,prepared,options);
}


// Readback of a completed settlement revision, not a new activation.
// Require exact pinned provenance and both served mirrors. A legacy day
// without a verified generation cannot establish an immutable no-op receipt.
export async function verifyCompletedSettlementRevision({dataRoot,day,settlementRef,comparisonBytes}){
  if(typeof dataRoot!=='string'||!path.isAbsolute(dataRoot)||!DAY.test(day)||!REF.test(settlementRef)||
     !Buffer.isBuffer(comparisonBytes))fail('invalid_arguments');
  try{
    const pinned=await readPinnedImmutableGeneration(dataRoot,day);
    const readRegular=async file=>{
      const st=await fs.lstat(file);
      if(!st.isFile()||st.nlink!==1)fail('nonregular_readback');
      return fs.readFile(file);
    };
    const source=JSON.parse(await readRegular(path.join(pinned.directory,'runtime','settlement-source.json')));
    if(source.schema!=='aiml.runtime-settlement-provenance.v35l'||source.day!==day||
       source.settlementRef!==settlementRef||source.comparisonSha256!==sha(comparisonBytes))return null;
    const files=[
      path.join(pinned.directory,'runtime','value-comparison.json'),
      path.join(dataRoot,'deploy-snapshots',day,'runtime','value-comparison.json'),
      path.join(dataRoot,'value-comparison',day+'.json')
    ];
    for(const file of files)if(!(await readRegular(file)).equals(comparisonBytes))return null;
    return {generation:pinned.generation,ref:pinned.ref,manifestHash:pinned.manifestHash,settlementRef,comparisonSha256:source.comparisonSha256};
  }catch{return null;}
}


// Compare publication timestamps only when a previous payload is present.
// Byte equality is an exact replay; a differing payload without reliable
// ordering evidence is ambiguous, not permission to replace it.
export function comparisonPublicationOrder(previous,incoming,day){
  if(previous.equals(incoming))return 'identical';
  let a,b;
  try{a=JSON.parse(previous);b=JSON.parse(incoming);}catch{return 'unverified';}
  if(a?.date!==day||b?.date!==day)return 'unverified';
  const iso=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(v)&&Number.isFinite(Date.parse(v));
  if(!iso(a.generatedAt)||!iso(b.generatedAt))return 'unverified';
  const old=Date.parse(a.generatedAt),next=Date.parse(b.generatedAt);
  return next>old?'advance':next<old?'regression':'conflict';
}

export async function inspectSettlementPublicationOrder({dataRoot,day,comparisonBytes}){
  const files=[
    path.join(dataRoot,'value-comparison',day+'.json'),
    path.join(dataRoot,'deploy-snapshots',day,'runtime','value-comparison.json')
  ];
  const pointer=path.join(dataRoot,'.snapshot-sync','immutable-generations',day,'current.json');
  try{await fs.lstat(pointer);const pinned=await readPinnedImmutableGeneration(dataRoot,day);files.push(path.join(pinned.directory,'runtime','value-comparison.json'));}
  catch(e){if(e.code!=='ENOENT')throw e;}
  for(const file of files){
    let st;
    try{st=await fs.lstat(file);}catch(e){if(e.code==='ENOENT')continue;throw e;}
    if(!st.isFile()||st.nlink!==1)return 'unverified';
    const order=comparisonPublicationOrder(await fs.readFile(file),comparisonBytes,day);
    if(order!=='identical'&&order!=='advance')return order;
  }
  return 'admitted';
}


// Recover only the last crash window: all immutable and served bytes are
// already committed but the owner died before releasing the marker.
export async function finalizeCompletedInterruptedSettlement({dataRoot,repo,day,settlementRef,comparisonBytes,expected}){
  const proof=inspectInterruptedPublication(dataRoot);
  if(!expected||proof.state!=='GONE'||proof.mode!=='settlement'||proof.day!==day||proof.ref!==settlementRef||
     proof.token!==expected.token||proof.ownerToken!==expected.ownerToken)fail('recovery_ticket_hold');
  const input={repo,ref:settlementRef,day,mode:'settlement',inputs:{'value-comparison.json':comparisonBytes},
    priorFiles:['value-comparison/'+day+'.json','deploy-snapshots/'+day+'/runtime/value-comparison.json',
      '.snapshot-sync/immutable-generations/'+day+'/current.json']};
  const verify=()=>verifyCompletedSettlementRevision({dataRoot,day,settlementRef,comparisonBytes});
  const {ticket,completed}=await claimCompletedSettlementPublication(dataRoot,proof,input,verify);
  await waitForPublicationReadersToDrain(dataRoot);
  const current=await verify();
  if(JSON.stringify(current)!==JSON.stringify(completed))fail('recovery_readback_changed');
  await finishPublication(dataRoot,ticket);
  return completed;
}


// Inspect only the exact old pointer and old/new mirror states recorded by
// the admitted transaction. Missing or foreign bytes never authorize replay.
export async function inspectPartialSettlementState({dataRoot,day,comparisonBytes,receipt}){
  const generic='value-comparison/'+day+'.json';
  const embedded='deploy-snapshots/'+day+'/runtime/value-comparison.json';
  const pointer='.snapshot-sync/immutable-generations/'+day+'/current.json';
  const rows=new Map(receipt.prior.map(x=>[x.name,x]));
  async function current(name){
    let target=dataRoot;
    const parts=name.split('/');
    for(let n=0;n<parts.length;n++){
      target=path.join(target,parts[n]);
      let st;try{st=await fs.lstat(target);}catch(e){if(e.code==='ENOENT')return null;throw e;}
      if(n<parts.length-1?!st.isDirectory():!st.isFile()||st.nlink!==1)fail('partial_nonregular');
    }
    return fs.readFile(target);
  }
  const matches=(bytes,row)=>row?.present===false?bytes===null:
    row?.present===true&&bytes!==null&&bytes.length===row.bytes&&sha(bytes)===row.sha256;
  // Only immutable-generation days are supported. Legacy pointer absence
  // is deliberately not enough to prove the base generation.
  const pointerBytes=await current(pointer);
  if(!pointerBytes||!matches(pointerBytes,rows.get(pointer)))return null;
  const pinned=await readPinnedImmutableGeneration(dataRoot,day);
  const writes=[];
  for(const name of [embedded,generic]){
    const bytes=await current(name);
    if(bytes?.equals(comparisonBytes))continue;
    if(!matches(bytes,rows.get(name)))return null;
    // The pinned day must already have an actual served directory.
    if(name===embedded){
      const st=await fs.lstat(path.join(dataRoot,'deploy-snapshots',day));
      if(!st.isDirectory())return null;
    }
    writes.push(name);
  }
  return {admitted:true,baseGeneration:pinned.generation,baseRef:pinned.ref,
    baseManifestHash:pinned.manifestHash,writes};
}

async function writeRecoveryMirror(file,bytes){
  await fs.mkdir(path.dirname(file),{recursive:true});
  const temp=file+'.recovery-'+randomUUID()+'.tmp';
  try{
    const h=await fs.open(temp,'wx',0o600);
    try{await h.writeFile(bytes);await h.sync();}finally{await h.close();}
    await fs.rename(temp,file);
    if(process.platform!=='win32'){const d=await fs.open(path.dirname(file),'r');try{await d.sync();}finally{await d.close();}}
  }finally{await fs.rm(temp,{force:true});}
}

export async function resumePartialInterruptedSettlement({dataRoot,repo,day,settlementRef,comparisonBytes,expected}){
  const proof=inspectInterruptedPublication(dataRoot);
  if(!expected||proof.state!=='GONE'||proof.mode!=='settlement'||proof.day!==day||proof.ref!==settlementRef||
     proof.token!==expected.token||proof.ownerToken!==expected.ownerToken)fail('recovery_ticket_hold');
  const input={repo,ref:settlementRef,day,mode:'settlement',inputs:{'value-comparison.json':comparisonBytes},
    priorFiles:['value-comparison/'+day+'.json','deploy-snapshots/'+day+'/runtime/value-comparison.json',
      '.snapshot-sync/immutable-generations/'+day+'/current.json']};
  const inspect=receipt=>inspectPartialSettlementState({dataRoot,day,comparisonBytes,receipt});
  const {ticket,receipt,plan}=await claimPartialSettlementPublication(dataRoot,proof,input,inspect);
  await waitForPublicationReadersToDrain(dataRoot);
  const fresh=await inspect(receipt);
  if(JSON.stringify(fresh)!==JSON.stringify(plan))fail('partial_plan_changed');
  const prepared=await prepareSettlementRevision({dataRoot,day,settlementRef,comparisonBytes});
  if(!prepared||prepared.ref!==plan.baseRef||prepared.manifestHash!==plan.baseManifestHash)fail('partial_base_changed');
  for(const name of plan.writes)await writeRecoveryMirror(path.join(dataRoot,...name.split('/')),comparisonBytes);
  await activateSettlementRevision(dataRoot,prepared);
  const completed=await verifyCompletedSettlementRevision({dataRoot,day,settlementRef,comparisonBytes});
  if(!completed||completed.generation!==prepared.generation)fail('partial_completion_unverified');
  await finishPublication(dataRoot,ticket);
  return {...completed,mirrorsWritten:plan.writes.length};
}
