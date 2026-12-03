import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {execFileSync} from "node:child_process";
import {createDailyInputCheckpoint,admitAcquisitionPath} from "./run-daily-isolated-input-checkpoint.js";
import {buildExactProviderConflictReport} from "../core/exact-provider-conflict-report.js";
const day="2026-12-01",name="data/canonical-fixtures/"+day+"/eng.1.json";
function fixture(fn){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"aiml-daily-checkpoint-test-")),repo=path.join(root,"repo");
 fs.mkdirSync(repo);
 const git=(...args)=>execFileSync("git",args,{cwd:repo,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
 const write=(n,v)=>{const f=path.join(repo,n);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,JSON.stringify(v)+"\n");};
 const row={canonicalId:"cid_a",dayKey:day,leagueSlug:"eng.1",providerIds:{flashscore:"abcd1234"}};
 try{
  git("init","-q");git("config","user.name","Test");git("config","user.email","test@invalid");git("config","core.autocrlf","false");
  write(name,{dayKey:day,leagueSlug:"eng.1",fixtures:[row]});
  write("data/fixtures.json",{fixtures:[]});write("data/coverage-reports/old.json",{old:true});
  git("add",".");git("commit","-qm","base");
  const head=git("rev-parse","HEAD"),reportPath=path.join(root,"report.json");
  fs.writeFileSync(reportPath,JSON.stringify(buildExactProviderConflictReport({dayKey:day,errors:[{canonicalId:"cid_a",error:"independent_provider_observation_conflict",providerFixtureId:"abcd1234"}],writeRequested:true,candidateWriteCount:0,writesApplied:0})));
  write(name,{dayKey:day,leagueSlug:"eng.1",fixtures:[row,{...row,canonicalId:"cid_b",providerIds:{flashscore:"efgh5678"}}]});
  write("data/coverage-reports/new.json",{new:true});fs.unlinkSync(path.join(repo,"data/coverage-reports/old.json"));
  const args={source:repo,day,reportPath,checkout:path.join(root,"checkout"),outputDirectory:path.join(root,"out")};
  fn({root,repo,git,write,head,args,row});
 }finally{fs.rmSync(root,{recursive:true,force:true});}
}
test("dirty acquisition checkpoint preserves exact bytes and original source; bundle imports independently",()=>fixture(({root,repo,git,head,args})=>{
 const status=git("status","--porcelain"),result=createDailyInputCheckpoint(args),r=result.receipt;
 assert.equal(r.baseCommit,head);assert.equal(r.changes.length,3);assert.equal(r.authority.productionWrite,false);
 assert.equal(git("rev-parse","HEAD"),head);assert.equal(git("status","--porcelain"),status);
 assert.equal(git("remote"),"");
 const receiver=path.join(root,"receiver");
 execFileSync("git",["clone","--quiet","--no-local",repo,receiver]);
 execFileSync("git",["fetch",path.join(args.outputDirectory,"daily-input.bundle"),"refs/heads/daily-isolated-input"],{cwd:receiver,stdio:"pipe"});
 const bytes=execFileSync("git",["show",r.checkpointCommit+":"+name],{cwd:receiver});
 assert.deepEqual(bytes,fs.readFileSync(path.join(repo,name)));
 result.verifySource();
 fs.appendFileSync(path.join(repo,name)," ");
 assert.throws(result.verifySource,/source_drift/);
}));
test("dirty non-acquisition writes and canonical deletion fail closed",()=>{
 for(const n of ["engine-v1/index.js","data/fixtures.json","data/deploy-snapshots/2026-12-01/value.json","data/canonical-fixtures/../x.json"])assert.throws(()=>admitAcquisitionPath(n,"M"));
 assert.throws(()=>admitAcquisitionPath(name,"D"));
 fixture(({write,args})=>{write("data/fixtures.json",{fixtures:[{}]});assert.throws(()=>createDailyInputCheckpoint(args),/unexpected_acquisition_change/);assert(!fs.existsSync(args.checkout));});
});
test("staged acquisition and unbound conflict fail before checkpoint creation",()=>{
 fixture(({git,args})=>{git("add",name);assert.throws(()=>createDailyInputCheckpoint(args),/staged_source/);});
 fixture(({args})=>{const report=JSON.parse(fs.readFileSync(args.reportPath));report.fixtureQuarantineCandidates[0].errors[0].providerFixtureId="wrong";fs.writeFileSync(args.reportPath,JSON.stringify(report));assert.throws(()=>createDailyInputCheckpoint(args),/unbound_error/);});
});
