import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {execFileSync} from "node:child_process";
import {persistIsolatedTruthCandidate,assertCompletedIsolatedTruth,assertCandidatePaths} from "./run-isolated-truth-candidate.js";
const day="2026-12-01";
const valid=()=>({dayKey:day,ok:false,failedLeagueCount:0,errors:[{error:"EXACT_PROVIDER_ISOLATION_DOWNSTREAM_HOLD"}],
  flashscoreFinalRefresh:{attempted:true,ok:true},isolation:{ok:true,status:"PROTECTED_CANONICAL_ROWS_PRESERVED"},
  canonicalRuntimeSync:{ok:true,skipped:false,preflight:{status:"RUNTIME_ISOLATION_BATCH_COMMITTED",authority:{runtimeWrite:true,publication:false}}}});
test("only complete isolated canonical/runtime result admits candidate",()=>{
  assert.equal(assertCompletedIsolatedTruth(valid(),day),true);
  for(const mutate of [
    x=>x.errors.push({error:"provider failure"}),
    x=>x.failedLeagueCount=1,x=>x.flashscoreFinalRefresh.ok=false,
    x=>x.canonicalRuntimeSync.skipped=true,x=>x.canonicalRuntimeSync.preflight.status="PREVIEW",
    x=>x.isolation.ok=false,x=>x.canonicalRuntimeSync.preflight.authority.publication=true,
    x=>x.dayKey="2026-12-02",x=>x.errors=[]]){
    const x=valid();mutate(x);assert.throws(()=>assertCompletedIsolatedTruth(x,day),/refresh_not_complete/);
  }
});
test("candidate writes are restricted to day truth and runtime",()=>{
  assert.doesNotThrow(()=>assertCandidatePaths(["data/canonical-fixtures/"+day+"/eng.1.json","data/fixtures.json"],day));
  for(const file of ["data/deploy-snapshots/"+day+"/fixtures.json","data/final-results/"+day+"/a.json",
    "data/canonical-fixtures/2026-12-02/eng.1.json","data/canonical-fixtures/"+day+"/../a.json","engine-v1/index.js"])
    assert.throws(()=>assertCandidatePaths([file],day),/unexpected_write/);
});

test("candidate commit and bundle preserve exact bytes without modifying source ref",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"aiml-truth-commit-test-"));
  const repo=path.join(root,"repo"),out=path.join(root,"out");
  fs.mkdirSync(repo);
  const git=(...args)=>execFileSync("git",args,{cwd:repo,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
  try{
    git("init","-q");git("config","user.name","Test");git("config","user.email","test@invalid");
    git("config","core.autocrlf","false");
    fs.mkdirSync(path.join(repo,"data"));
    const file="data/fixtures.json";
    fs.writeFileSync(path.join(repo,file),'{"fixtures":[]}\n');
    git("add",file);git("commit","-qm","base");
    const head=git("rev-parse","HEAD");
    git("checkout","--detach",head);
    fs.writeFileSync(path.join(repo,file),'{"fixtures":[{"id":"eligible"}]}\n');
    assert.throws(()=>persistIsolatedTruthCandidate({candidate:repo,head,day,paths:[],reportBytes:Buffer.from("{}"),outputDirectory:out}),/inventory_drift/);
    assert.equal(fs.existsSync(out),false);
    const result=persistIsolatedTruthCandidate({candidate:repo,head,day,paths:[file],reportBytes:Buffer.from("{}"),outputDirectory:out});
    assert.notEqual(result.candidateCommit,head);
    assert.equal(git("rev-parse","HEAD^"),head);
    assert.equal(result.authority.publication,false);
    assert.match(result.bundleSha256,/^[a-f0-9]{64}$/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(out,"candidate-manifest.json"),"utf8")).candidateCommit,result.candidateCommit);
    assert.throws(()=>persistIsolatedTruthCandidate({candidate:repo,head:result.candidateCommit,day,paths:[],reportBytes:Buffer.from("{}"),outputDirectory:out}),/output_already_exists/);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
