import fs from 'node:fs';
import path from 'node:path';
import {digest,signature} from '../value/unified-shadow.js';
import {projectPinnedProspectivePreview} from '../api/three-plan-prospective-preview.js';

const schema='ai-matchlab.three-plan-prospective-checkpoint.v1';
const stateSchema='ai-matchlab.three-plan-prospective-recovery-state.v1';
const MAX_OBJECT=16*1024*1024,MAX_STATE=65536,MAX_TOTAL=128*1024*1024,MAX_ARTIFACTS=512,MAX_MANIFEST=1024*1024;
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const dayValid=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const namePattern=/^(\d{4}-\d{2}-\d{2})-([a-f0-9]{64})\.json$/;
const within=(a,b)=>{const r=path.relative(a,b);return r===''||(!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep));};
function scope(...dirs){
 for(const d of dirs)if(typeof d!=='string'||!path.isAbsolute(d)||fs.realpathSync(d)!==d||!fs.statSync(d).isDirectory())throw Error('checkpoint_directory_invalid');
 for(let i=0;i<dirs.length;i++)for(let j=i+1;j<dirs.length;j++)if(within(dirs[i],dirs[j])||within(dirs[j],dirs[i]))throw Error('checkpoint_scope_overlap');
}
function read(file,max){
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{
  const st=fs.fstatSync(fd);
  if(!st.isFile()||st.size>max)throw Error('checkpoint_object_invalid');
  const bytes=fs.readFileSync(fd);
  if(bytes.length!==st.size||bytes.length>max)throw Error('checkpoint_object_size_changed');
  return bytes;
 }finally{fs.closeSync(fd);}
}
function syncDir(dir){const fd=fs.openSync(dir,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
function existing(file,max){
 try{return read(file,max);}catch(e){if(e.code==='ENOENT')return null;throw e;}
}
// Controlled single-writer directories only. Immutable objects are linked
// before directory fsync. No existing object is overwritten or deleted.
function install(dir,name,bytes,max){
 const file=path.join(dir,name),old=existing(file,max);
 if(old){if(!old.equals(bytes))throw Error('checkpoint_existing_conflict');return false;}
 const temp=fs.mkdtempSync(path.join(dir,'.checkpoint-'));
 try{
  const pending=path.join(temp,'bytes'),fd=fs.openSync(pending,'wx',0o600);
  try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  let created=true;
  try{fs.linkSync(pending,file);}catch(e){if(e.code!=='EEXIST')throw e;created=false;}
  if(!read(file,max).equals(bytes))throw Error('checkpoint_existing_conflict');
  syncDir(dir);return created;
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
}
function verifyState(bytes){
 const {stateSignature,...s}=JSON.parse(bytes.toString('utf8'));
 if(!hash(stateSignature)||signature(s)!==stateSignature||s.schema!==stateSchema||s.publicationAuthorized!==false||!dayValid(s.startDay)||!dayValid(s.operationalDay)||!dayValid(s.nextCursor)||s.startDay>s.nextCursor||s.nextCursor>s.operationalDay||!Number.isSafeInteger(s.sequence)||s.sequence<1||!Array.isArray(s.lastBatch)||s.lastBatch.length<1||s.lastBatch.length>15||s.lastBatch[0].day!==s.operationalDay||new Set(s.lastBatch.map(r=>r.day)).size!==s.lastBatch.length)throw Error('checkpoint_state_invalid');
 for(const r of s.lastBatch){
  if(!dayValid(r.day)||r.day<s.startDay||r.day>s.operationalDay||!['HOLD','MATERIALIZED','UNCHANGED'].includes(r.status)||(r.status==='HOLD'?typeof r.reason!=='string':!hash(r.sha256)))throw Error('checkpoint_state_row_invalid');
 }
 return s;
}
function verifyArtifact(name,bytes){
 const m=namePattern.exec(name);
 if(!m||!dayValid(m[1])||digest(bytes)!==m[2])throw Error('checkpoint_artifact_hash_mismatch');
 projectPinnedProspectivePreview(JSON.parse(bytes.toString('utf8')),m[1]);
 return {name,day:m[1],sha256:m[2],bytes:bytes.length};
}
function inventory(dir){
 const names=[];
 for(const e of fs.readdirSync(dir,{withFileTypes:true})){
  // An interrupted earlier worker can leave its private temporary directory.
  // Never consume or delete it as authoritative evidence.
  if(e.isDirectory()&&/^\.(prospective|checkpoint)-[A-Za-z0-9]{6}$/.test(e.name))continue;
  if(!e.isFile()||!namePattern.test(e.name))throw Error('checkpoint_inventory_entry_invalid');
  names.push(e.name);
 }
 if(names.length>MAX_ARTIFACTS)throw Error('checkpoint_inventory_limit');
 return names.sort();
}
function checkMembership(s,entries){
 const names=new Set(entries.map(e=>e.name));
 for(const r of s.lastBatch)if(r.status!=='HOLD'&&!names.has(r.day+'-'+r.sha256+'.json'))throw Error('checkpoint_completed_artifact_missing');
 if(entries.some(e=>e.day<s.startDay||e.day>s.operationalDay))throw Error('checkpoint_artifact_outside_state_scope');
}
function objectName(sha){if(!hash(sha))throw Error('checkpoint_hash_invalid');return 'object-'+sha+'.json';}
function readObject(store,e,max){
 if(!e||!hash(e.sha256)||!Number.isSafeInteger(e.bytes)||e.bytes<1||e.bytes>max)throw Error('checkpoint_object_descriptor_invalid');
 const b=read(path.join(store,objectName(e.sha256)),max);
 if(b.length!==e.bytes||digest(b)!==e.sha256)throw Error('checkpoint_object_hash_mismatch');
 return b;
}
/** Prepare a portable, immutable checkpoint for a separately admitted private
 * transport. No network, upload, encryption, latest pointer, scheduler or
 * publication authorization. The manifest is installed only after every object
 * and every successful last-batch entry has been verified. */
export function packProspectiveCheckpoint({stateBase,outputBase,storeBase}){
 scope(stateBase,outputBase,storeBase);
 const state=read(path.join(stateBase,'recovery-state.json'),MAX_STATE),s=verifyState(state);
 let total=state.length;
 const items=inventory(outputBase).map(name=>{
  const bytes=read(path.join(outputBase,name),MAX_OBJECT);total+=bytes.length;
  if(total>MAX_TOTAL)throw Error('checkpoint_total_limit');
  return {entry:verifyArtifact(name,bytes),bytes};
 });
 const entries=items.map(x=>x.entry);checkMembership(s,entries);
 const stateEntry={sha256:digest(state),bytes:state.length};
 const body={schema,sequence:s.sequence,startDay:s.startDay,operationalDay:s.operationalDay,nextCursor:s.nextCursor,state:stateEntry,artifacts:entries,publicationAuthorized:false};
 const manifest=Buffer.from(JSON.stringify(body,null,2)+'\n'),manifestSha256=digest(manifest);
 if(manifest.length>MAX_MANIFEST)throw Error('checkpoint_manifest_limit');
 let objectsCreated=Number(install(storeBase,objectName(stateEntry.sha256),state,MAX_STATE));
 for(const item of items)objectsCreated+=Number(install(storeBase,objectName(item.entry.sha256),item.bytes,MAX_OBJECT));
 const manifestFile='manifest-'+manifestSha256+'.json';
 const created=install(storeBase,manifestFile,manifest,MAX_MANIFEST);
 return {status:created?'PACKED':'UNCHANGED',manifestFile,manifestSha256,sequence:s.sequence,artifactCount:entries.length,objectsCreated,publicationAuthorized:false};
}
function loadCheckpoint(storeBase,manifestSha256){
 if(!hash(manifestSha256))throw Error('checkpoint_manifest_pin_required');
 const bytes=read(path.join(storeBase,'manifest-'+manifestSha256+'.json'),MAX_MANIFEST);
 if(digest(bytes)!==manifestSha256)throw Error('checkpoint_manifest_hash_mismatch');
 const m=JSON.parse(bytes.toString('utf8'));
 if(m.schema!==schema||m.publicationAuthorized!==false||!Array.isArray(m.artifacts)||m.artifacts.length>MAX_ARTIFACTS)throw Error('checkpoint_manifest_invalid');
 const state=readObject(storeBase,m.state,MAX_STATE),s=verifyState(state);
 if(m.sequence!==s.sequence||m.startDay!==s.startDay||m.operationalDay!==s.operationalDay||m.nextCursor!==s.nextCursor)throw Error('checkpoint_manifest_state_mismatch');
 let total=state.length,previous='';
 const items=m.artifacts.map(e=>{
  if(typeof e?.name!=='string'||e.name<=previous)throw Error('checkpoint_manifest_inventory_invalid');
  previous=e.name;
  const b=readObject(storeBase,e,MAX_OBJECT);total+=b.length;
  if(total>MAX_TOTAL)throw Error('checkpoint_total_limit');
  const expected=verifyArtifact(e.name,b);
  if(signature(e)!==signature(expected))throw Error('checkpoint_manifest_entry_mismatch');
  return {entry:expected,bytes:b};
 });
 checkMembership(s,items.map(x=>x.entry));
 return {state,s,items};
}
/** Restore into a clean or exactly matching interrupted worker. No inferred
 * latest generation, no rollback of an existing differing checkpoint. State
 * is installed last, after all verified artifact bytes are available. */
export function restoreProspectiveCheckpoint({stateBase,outputBase,storeBase,manifestSha256}){
 scope(stateBase,outputBase,storeBase);
 const {state,s,items}=loadCheckpoint(storeBase,manifestSha256);
 const target=existing(path.join(stateBase,'recovery-state.json'),MAX_STATE);
 if(target&&!target.equals(state))throw Error('checkpoint_restore_state_conflict');
 const byName=new Map(items.map(x=>[x.entry.name,x.bytes]));
 for(const name of inventory(outputBase)){
  const expected=byName.get(name);
  if(!expected||!read(path.join(outputBase,name),MAX_OBJECT).equals(expected))throw Error('checkpoint_restore_artifact_conflict');
 }
 let created=0;
 for(const x of items)created+=Number(install(outputBase,x.entry.name,x.bytes,MAX_OBJECT));
 const stateCreated=install(stateBase,'recovery-state.json',state,MAX_STATE);
 return {status:stateCreated||created?'RESTORED':'UNCHANGED',manifestSha256,sequence:s.sequence,artifactCount:items.length,artifactsCreated:created,publicationAuthorized:false};
}
