import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {resolveDataPath,ensureDir} from "./data-root.js";

const hash=b=>crypto.createHash("sha256").update(b).digest("hex");
const dayOK=d=>typeof d==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(d);
const slugOK=s=>typeof s==="string"&&/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(s)&&!s.includes("..");
const read=f=>{try{return fs.readFileSync(f);}catch(e){if(e.code==="ENOENT")return null;throw e;}};
const same=(a,b)=>a===null?b===null:b!==null&&a.equals(b);
function syncDir(dir){const fd=fs.openSync(dir,"r");try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
function atomic(file,bytes){
  ensureDir(path.dirname(file));
  const tmp=file+".txn-"+crypto.randomUUID()+".tmp";
  try{
    const fd=fs.openSync(tmp,"wx",0o600);
    try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    fs.renameSync(tmp,file);syncDir(path.dirname(file));
  }finally{fs.rmSync(tmp,{force:true});}
}
function encode(b){return b===null?null:{bytes:b.toString("base64"),sha256:hash(b)};}
function decode(v){
  if(v===null)return null;
  if(!v||typeof v.bytes!=="string"||! /^[a-f0-9]{64}$/.test(v.sha256||""))throw Error("binding_journal_invalid_payload");
  const b=Buffer.from(v.bytes,"base64");
  if(b.toString("base64")!==v.bytes||hash(b)!==v.sha256)throw Error("binding_journal_invalid_hash");
  return b;
}
export function createRecoveryBindingJournal(root=resolveDataPath("recovery-binding-journal"), dataRoot=resolveDataPath()){
  const paths=(day,slug)=>{
    if(!dayOK(day)||!slugOK(slug))throw Error("binding_journal_invalid_scope");
    return [path.join(dataRoot,"canonical-fixtures",day,slug+".json"),path.join(dataRoot,"canonical-registry",day+".json")];
  };
  const journal=day=>{if(!dayOK(day))throw Error("binding_journal_invalid_day");return path.join(root,day+".json");};
  const lock=day=>path.join(root,day+".lock");
  function withLock(day,fn){
    journal(day);ensureDir(root);
    // Linux flock binds to the inherited open file description, not a PID
    // or a lease. Closing the parent fd (including SIGKILL) releases it.
    // Never unlink the inode: a second process may already have it open.
    if(process.platform!=="linux")throw Error("binding_journal_lock_platform_unsupported");
    const fd=fs.openSync(lock(day),"a+",0o600);
    try{
      const result=spawnSync("flock",["-n","-E","75","3"],{stdio:["ignore","pipe","pipe",fd]});
      if(result.error)throw Error("binding_journal_lock_unavailable",{cause:result.error});
      if(result.status===75)throw Error("binding_journal_lock_held");
      if(result.status!==0)throw Error("binding_journal_lock_failed:"+result.status);
      syncDir(root);
      return fn();
    }finally{fs.closeSync(fd);}
  }
  function recoverLocked(day){
    const file=journal(day),raw=read(file);
    if(raw===null)return false;
    const record=JSON.parse(raw);
    if(record.schema!=="ai-matchlab.recovery-binding-journal.v1"||record.day!==day||!Array.isArray(record.before)||!Array.isArray(record.after)||record.before.length!==2||record.after.length!==2)throw Error("binding_journal_invalid_record");
    const targets=paths(day,record.slug),before=record.before.map(decode),after=record.after.map(decode);
    if(before[0]===null||after.some(b=>b===null))throw Error("binding_journal_invalid_images");
    const actual=targets.map(read);
    if(actual.some((b,i)=>!same(b,before[i])&&!same(b,after[i])))throw Error("binding_journal_external_drift");
    // Roll forward only after verifying BOTH targets against exact images.
    for(let i=0;i<2;i++){
      const now=read(targets[i]);
      if(!same(now,before[i])&&!same(now,after[i]))throw Error("binding_journal_external_drift");
      if(!same(now,after[i]))atomic(targets[i],after[i]);
    }
    if(targets.some((f,i)=>!same(read(f),after[i])))throw Error("binding_journal_postwrite_drift");
    fs.unlinkSync(file);syncDir(root);return true;
  }
  function commit(day,slug,before,after){
    return withLock(day,()=>{
      if(read(journal(day))!==null)throw Error("binding_journal_recovery_required");
      const targets=paths(day,slug);
      if(before.length!==2||after.length!==2||before[0]===null||after.some(b=>!Buffer.isBuffer(b)))throw Error("binding_journal_invalid_images");
      if(targets.some((f,i)=>!same(read(f),before[i])))throw Error("binding_journal_input_drift");
      atomic(journal(day),Buffer.from(JSON.stringify({schema:"ai-matchlab.recovery-binding-journal.v1",day,slug,before:before.map(encode),after:after.map(encode)})));
      recoverLocked(day);
    });
  }
  return {commit,recover:day=>withLock(day,()=>recoverLocked(day)),pending:day=>read(journal(day))!==null,
    withWriteAdmission:(day,fn)=>withLock(day,()=>{
      if(read(journal(day))!==null)throw Error("binding_journal_recovery_required");
      return fn();
    })};
}
