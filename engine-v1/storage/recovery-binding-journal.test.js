import {test as nodeTest} from "node:test";
const test=(name,fn)=>nodeTest(name,{skip:process.platform!=="linux"?"Linux flock runtime required":false},fn);
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {createRecoveryBindingJournal} from "./recovery-binding-journal.js";
const day="2026-12-04",slug="eng.1";
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"binding-journal-"));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const journalRoot=path.join(root,"journal"),canonical=path.join(root,"canonical-fixtures",day,slug+".json"),registry=path.join(root,"canonical-registry",day+".json");
 fs.mkdirSync(path.dirname(canonical),{recursive:true});fs.mkdirSync(path.dirname(registry),{recursive:true});fs.mkdirSync(journalRoot);
 const before=[Buffer.from("old-canonical"),null],after=[Buffer.from("new-canonical"),Buffer.from("new-registry")];
 fs.writeFileSync(canonical,before[0]);
 const encode=b=>b===null?null:{bytes:b.toString("base64"),sha256:crypto.createHash("sha256").update(b).digest("hex")};
 const record=()=>fs.writeFileSync(path.join(journalRoot,day+".json"),JSON.stringify({schema:"ai-matchlab.recovery-binding-journal.v1",day,slug,before:before.map(encode),after:after.map(encode)}));
 return {journal:createRecoveryBindingJournal(journalRoot,root),canonical,registry,journalRoot,before,after,record};
}
test("durable journal commits both exact images",t=>{const f=fixture(t);f.journal.commit(day,slug,f.before,f.after);assert.deepEqual(fs.readFileSync(f.canonical),f.after[0]);assert.deepEqual(fs.readFileSync(f.registry),f.after[1]);assert.equal(f.journal.pending(day),false);});
for(const phase of [0,1,2])test("recovery resumes exact interrupted phase "+phase,t=>{const f=fixture(t);f.record();if(phase>=1)fs.writeFileSync(f.canonical,f.after[0]);if(phase>=2)fs.writeFileSync(f.registry,f.after[1]);assert.equal(f.journal.recover(day),true);assert.deepEqual(fs.readFileSync(f.canonical),f.after[0]);assert.deepEqual(fs.readFileSync(f.registry),f.after[1]);assert.equal(f.journal.recover(day),false);});
test("drift is fail closed before either image is changed",t=>{const f=fixture(t);f.record();fs.writeFileSync(f.registry,"external");assert.throws(()=>f.journal.recover(day),/external_drift/);assert.deepEqual(fs.readFileSync(f.canonical),f.before[0]);assert.equal(fs.readFileSync(f.registry,"utf8"),"external");assert(f.journal.pending(day));});
test("concurrent cooperating writer is refused and released lock is reusable",t=>{
 const f=fixture(t),fd=fs.openSync(path.join(f.journalRoot,day+".lock"),"a+");
 try{
   assert.equal(spawnSync("flock",["-n","3"],{stdio:["ignore","pipe","pipe",fd]}).status,0);
   assert.throws(()=>f.journal.commit(day,slug,f.before,f.after),/lock_held/);
   assert.deepEqual(fs.readFileSync(f.canonical),f.before[0]);
 }finally{fs.closeSync(fd);}
 f.journal.commit(day,slug,f.before,f.after);
 assert.deepEqual(fs.readFileSync(f.registry),f.after[1]);
});
for(const phase of ["journal","canonical","registry"])test("real SIGKILL after "+phase+" rename releases lock and recovers",t=>{
 const f=fixture(t),root=path.dirname(f.journalRoot);
 const target={journal:path.join(f.journalRoot,day+".json"),canonical:f.canonical,registry:f.registry}[phase];
 const childCode=`
 import fs from "node:fs";
 import {createRecoveryBindingJournal} from ${JSON.stringify(new URL("./recovery-binding-journal.js",import.meta.url).href)};
 const [journalRoot,root,target,day,slug]=process.argv.slice(1);
 const rename=fs.renameSync;
 fs.renameSync=(from,to)=>{rename(from,to);if(to===target)process.kill(process.pid,"SIGKILL");};
 createRecoveryBindingJournal(journalRoot,root).commit(day,slug,[Buffer.from("old-canonical"),null],[Buffer.from("new-canonical"),Buffer.from("new-registry")]);
 process.exit(91);
 `;
 const result=spawnSync(process.execPath,["--input-type=module","-e",childCode,f.journalRoot,root,target,day,slug],{encoding:"utf8",timeout:15000});
 assert.equal(result.signal,"SIGKILL",result.stderr);
 assert(f.journal.pending(day));
 assert.equal(f.journal.recover(day),true);
 assert.deepEqual(fs.readFileSync(f.canonical),f.after[0]);
 assert.deepEqual(fs.readFileSync(f.registry),f.after[1]);
 assert.equal(f.journal.recover(day),false);
});

test("ordinary writer admission refuses pending transaction and shares kernel lock",t=>{
 const f=fixture(t);
 f.record();let called=0;
 assert.throws(()=>f.journal.withWriteAdmission(day,()=>called++),/recovery_required/);
 assert.equal(called,0);
 f.journal.recover(day);
 f.journal.withWriteAdmission(day,()=>{
   assert.throws(()=>f.journal.withWriteAdmission(day,()=>called++),/lock_held/);
   called++;
 });
 assert.equal(called,1);
});
