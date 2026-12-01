import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {planIsolatedRuntimeSync,applyIsolatedRuntimeSandbox} from "./json-db.js";
const row=(id,home,away,key=id)=>({canonicalId:id,matchId:id,matchKey:key,homeTeam:home,awayTeam:away,kickoffUtc:"2026-12-01T12:00:00Z",dayKey:"2026-12-01",providerIds:{flashscore:id},source:"flashscore",status:"PRE"});
const blocked=row("blocked","Alpha FC","Beta FC"),open=row("open","Gamma FC","Delta FC");
test("runtime preflight holds protected rows and simulates unrelated changes without mutating input",()=>{
 const db=[structuredClone(blocked),structuredClone(open)],before=JSON.stringify(db);
 const result=planIsolatedRuntimeSync(db,[blocked,{...open,status:"FT"}],["blocked"]);
 assert.equal(result.planned,1);assert.equal(result.held,1);assert.equal(result.protectedRuntimeRows,1);
 assert.equal(JSON.stringify(db),before);assert.equal(result.authority.runtimeWrite,false);
});
test("runtime preflight rejects exact and fuzzy target collisions",()=>{
 for(const bad of [{...open,matchKey:"blocked"},{...open,providerIds:{flashscore:"blocked"}},{...open,homeTeam:"Alpha FC",awayTeam:"Beta FC"}]){
  assert.throws(()=>planIsolatedRuntimeSync([blocked,open],[blocked,bad],["blocked"]),/exact_provider_runtime_isolation:/);
 }
});
test("runtime preflight freezes legacy fuzzy alias and refuses missing canonical baseline",()=>{
 const legacy={...blocked,canonicalId:"legacy",matchId:"legacy",matchKey:"legacy",providerIds:{}};
 assert.throws(()=>planIsolatedRuntimeSync([legacy],[blocked,{...open,homeTeam:"Alpha FC",awayTeam:"Beta FC"}],["blocked"]),/protected_identity_collision|protected_runtime_target/);
 assert.throws(()=>planIsolatedRuntimeSync([], [open],["blocked"]),/missing_protected_canonical/);
});

test("higher priority matchKey cannot mask a protected fuzzy collision in either row order",()=>{
 const bad={...open,homeTeam:blocked.homeTeam,awayTeam:blocked.awayTeam};
 for(const existing of [[blocked,open],[open,blocked],[]])
  assert.throws(()=>planIsolatedRuntimeSync(existing,[blocked,bad],["blocked"]),/protected_identity_collision/);
});

function sandbox(fn){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),"aiml-runtime-isolation-"));
 try{
  const file=path.join(directory,"fixtures.json");
  const raw=Buffer.from(JSON.stringify({fixtures:[blocked,open],otherMetadata:"preserved"}));
  fs.writeFileSync(file,raw);
  return fn(directory,file,raw);
 }finally{fs.rmSync(directory,{recursive:true,force:true});}
}
test("sandbox transaction persists unrelated candidate and preserves protected row and metadata",()=>sandbox((directory,file,raw)=>{
 const result=applyIsolatedRuntimeSandbox({directory,expectedBytes:raw,canonicalRows:[blocked,{...open,status:"FT"}],protectedCanonicalIds:["blocked"]});
 const actual=JSON.parse(fs.readFileSync(file,"utf8"));
 assert.deepEqual(actual.fixtures[0],blocked);
 assert.equal(actual.fixtures[1].status,"FT");
 assert.equal(actual.otherMetadata,"preserved");
 assert.equal(result.sandboxWrite,true);
 assert.equal(result.authority.runtimeWrite,false);
 assert.deepEqual(fs.readdirSync(directory),["fixtures.json"]);
}));
test("sandbox rejects stale baseline, collision, existing lock and temp without changing DB",()=>sandbox((directory,file,raw)=>{
 const args={directory,expectedBytes:raw,canonicalRows:[blocked,open],protectedCanonicalIds:["blocked"]};
 assert.throws(()=>applyIsolatedRuntimeSandbox({...args,expectedBytes:Buffer.from("{}")}),/db_drift/);
 assert.throws(()=>applyIsolatedRuntimeSandbox({...args,canonicalRows:[blocked,{...open,matchKey:blocked.matchKey}]}),/protected_identity_collision/);
 const lock=path.join(directory,".fixtures.lock");
 fs.mkdirSync(lock);assert.throws(()=>applyIsolatedRuntimeSandbox(args),/EEXIST/);fs.rmdirSync(lock);
 const temp=path.join(directory,"fixtures.json.tmp");
 fs.writeFileSync(temp,"foreign");assert.throws(()=>applyIsolatedRuntimeSandbox(args),/EEXIST/);
 assert.equal(fs.readFileSync(temp,"utf8"),"foreign");
 assert.deepEqual(fs.readFileSync(file),raw);
}));


// Verify source boundaries as a narrow guard against accidentally adding a
// legacy read-before-lock writer. Behavioral isolated integration follows
// separately; this test deliberately does not touch the live fixture DB.
test("all four module writers enter a shared transaction before reading",()=>{
 const source=fs.readFileSync(new URL("./json-db.js",import.meta.url),"utf8");
 for(const name of ["upsertFixture","upsertFixtureWithMeta","markDayFinal","patchFixtureAssessment"]){
  const start=source.indexOf("export function "+name+"(");
  assert.notEqual(start,-1);
  const end=source.indexOf("\nexport function ",start+1);
  const body=source.slice(start,end<0?undefined:end);
  assert.match(body,/return transactDb\(db=>\{/);
  assert.doesNotMatch(body,/readDb\(\)|writeDb\(/);
 }
 const tx=source.slice(source.indexOf("function transactDb("),source.indexOf("export function getFixtureById("));
 assert.ok(tx.indexOf("acquireLock()")<tx.indexOf("fs.readFileSync(dbPath)"));
 assert.doesNotMatch(tx,/unlinkSync\(dbPath\)/);
 assert.match(tx,/fs\.openSync\(dbTmpPath,"wx"\)/);
 assert.match(tx,/fs\.renameSync\(dbTmpPath,dbPath\)/);
});


// Execute the actual module in a disposable copy with its original relative
// layout. Symlink only the read-only dependency trees; the DB path is local
// to the sandbox. Never import a writer against repository data.
import {spawn} from "node:child_process";
import {fileURLToPath,pathToFileURL} from "node:url";
async function withWriterSandbox(fn){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"aiml-writers-"));
 try{
  const engine=path.join(dir,"engine-v1"),storage=path.join(engine,"storage"),data=path.join(dir,"data");
  fs.mkdirSync(storage,{recursive:true});fs.mkdirSync(data);
  const original=fileURLToPath(new URL("../",import.meta.url));
  // Copy module dependency tree so transitive relative imports remain valid.
  // Exclude data, node_modules and test files; dependencies resolve via link.
  fs.cpSync(original,engine,{recursive:true,filter:src=>{
   const name=path.basename(src);
   return name!=="node_modules"&&name!=="data"&&name!==".git"&&!/\.test\.[cm]?js$/.test(name);
  }});
  // Preserve the actual cross-root shared league dependencies as copies,
  // not links into a live repository. Root package marks these .js as ESM.
  fs.cpSync(path.join(original,"..","workers","_shared"),path.join(dir,"workers","_shared"),{recursive:true});
  fs.writeFileSync(path.join(dir,"package.json"),JSON.stringify({type:"module"}));
  fs.writeFileSync(path.join(engine,"package.json"),JSON.stringify({type:"module"}));
  for(const [from,to] of [[path.join(original,"node_modules"),path.join(engine,"node_modules")],[path.join(original,"..","node_modules"),path.join(dir,"node_modules")]]){
   if(fs.existsSync(from))fs.symlinkSync(from,to,"junction");
  }
  const moduleUrl=pathToFileURL(path.join(storage,"json-db.js")).href;
  const file=path.join(data,"fixtures.json");
  fs.writeFileSync(file,JSON.stringify({fixtures:[blocked,open],otherMetadata:"preserved"}));
  const run=body=>new Promise((resolve,reject)=>{
   const child=spawn(process.execPath,["--input-type=module","-e","import * as db from "+JSON.stringify(moduleUrl)+";\n"+body],{cwd:dir,stdio:["ignore","pipe","pipe"]});
   let out="",err="";
   child.stdout.on("data",v=>out+=v);child.stderr.on("data",v=>err+=v);
   child.on("error",reject);
   child.on("close",code=>code===0?resolve(out):reject(Error("writer_exit_"+code+":"+err)));
  });
  await fn({file,data,run});
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
test("actual concurrent module writers preserve independent updates",async()=>withWriterSandbox(async({file,data,run})=>{
 const independent=Array.from({length:8},(_,i)=>({...row("extra-"+i,"Home "+i,"Away "+i),kickoffUtc:"2026-12-01T"+String(i).padStart(2,"0")+":00:00Z"}));
 const results=await Promise.allSettled(independent.map((r,i)=>run("db."+ (i%2?"upsertFixtureWithMeta":"upsertFixture")+"("+JSON.stringify(r)+");")));
 for(const result of results)if(result.status==="rejected")throw result.reason;
 let actual=JSON.parse(fs.readFileSync(file,"utf8"));
 assert.equal(actual.fixtures.length,10);
 assert.deepEqual(actual.fixtures.find(x=>x.matchId==="blocked"),blocked);
 assert.deepEqual(actual.fixtures.find(x=>x.matchId==="open"),open);
 assert.equal(actual.otherMetadata,"preserved");
 for(const r of independent)assert.deepEqual(actual.fixtures.find(x=>x.matchId===r.matchId),r);
 await Promise.all([
  run("db.markDayFinal('2026-12-01');"),
  run("if(!db.patchFixtureAssessment('Gamma FC','Delta FC','2026-12-01',{test:true}))throw Error('assessment_missing');")
 ]);
 actual=JSON.parse(fs.readFileSync(file,"utf8"));
 assert.equal(actual.fixtures.length,10);
 assert.ok(actual.fixtures.every(x=>x.state==="final"&&x.finalized===1));
 assert.deepEqual(actual.fixtures.find(x=>x.matchId==="open").aiAssessment,{test:true});
 assert.equal(fs.existsSync(path.join(data,".fixtures.lock")),false);
 assert.equal(fs.existsSync(path.join(data,"fixtures.json.tmp")),false);
}));
test("actual writer rejects invalid primary and foreign temporary file without replacing them",async()=>withWriterSandbox(async({file,data,run})=>{
 const raw=fs.readFileSync(file);
 const temp=path.join(data,"fixtures.json.tmp");
 fs.writeFileSync(temp,"foreign");
 await assert.rejects(run("db.upsertFixture("+JSON.stringify(open)+");"),/EEXIST/);
 assert.equal(fs.readFileSync(temp,"utf8"),"foreign");
 assert.deepEqual(fs.readFileSync(file),raw);
 fs.unlinkSync(temp);
 fs.writeFileSync(file,'{"fixtures":null}');
 await assert.rejects(run("db.upsertFixture("+JSON.stringify(open)+");"),/db_invalid_primary/);
 assert.equal(fs.readFileSync(file,"utf8"),'{"fixtures":null}');
 assert.equal(fs.existsSync(path.join(data,".fixtures.lock")),false);
}));


test("actual isolated batch uses common lock and retains held row",async()=>withWriterSandbox(async({file,data,run})=>{
 const request={canonicalRows:[blocked,{...open,status:"FT",scoreHome:2,scoreAway:1}],protectedCanonicalIds:["blocked"]};
 const out=await run("console.log(JSON.stringify(db.applyIsolatedRuntimeSync({..."+JSON.stringify(request)+",verifyCanonicalInput:()=>{}})));");
 const result=JSON.parse(out.trim());
 assert.equal(result.status,"RUNTIME_ISOLATION_BATCH_COMMITTED");
 assert.equal(result.authority.publication,false);
 const actual=JSON.parse(fs.readFileSync(file,"utf8"));
 assert.deepEqual(actual.fixtures[0],blocked);
 assert.equal(actual.fixtures[1].status,"FT");
 assert.equal(actual.otherMetadata,"preserved");
 const before=fs.readFileSync(file);
 await assert.rejects(run("db.applyIsolatedRuntimeSync({..."+JSON.stringify(request)+",verifyCanonicalInput:()=>{throw Error('canonical_drift')}});"),/canonical_drift/);
 assert.deepEqual(fs.readFileSync(file),before);
 await assert.rejects(run("db.applyIsolatedRuntimeSync({..."+JSON.stringify({...request,canonicalRows:[blocked,{...open,matchKey:blocked.matchKey}]})+",verifyCanonicalInput:()=>{}});"),/protected_identity_collision/);
 assert.deepEqual(fs.readFileSync(file),before);
 assert.equal(fs.existsSync(path.join(data,".fixtures.lock")),false);
}));
