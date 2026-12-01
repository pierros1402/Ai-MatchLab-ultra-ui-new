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
