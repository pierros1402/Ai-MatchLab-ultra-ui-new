import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {persistIsolatedTruthCandidate} from "./run-isolated-truth-candidate.js";
import {verifyIsolatedTruthCandidate} from "./verify-isolated-truth-candidate.js";

const day="2026-12-01",held={canonicalId:"held",matchId:"held",dayKey:day,leagueSlug:"eng.1",providerIds:{flashscore:"native-held"},status:"PRE"};
const eligible={canonicalId:"eligible",matchId:"eligible",dayKey:day,leagueSlug:"eng.1",providerIds:{flashscore:"native-eligible"},status:"PRE"};
const report={schema:"ai-matchlab.exact-provider-conflict-report.v1",dayKey:day,status:"BLOCKED_PENDING_EVIDENCE",writeRequested:true,writesApplied:0,candidateWriteCount:0,runErrors:[],
 fixtureQuarantineCandidates:[{canonicalId:"held",disposition:"HOLD_FOR_INDEPENDENT_EVIDENCE",errors:[{canonicalId:"held",error:"independent_provider_observation_conflict",providerFixtureId:"native-held"}]}],
 authority:{canonicalIdentityMutation:false,fixtureSuppression:false,publication:false}};
test("independent bundle import binds commit, report, paths, bytes and protected truth",()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"aiml-verify-test-"));
 const source=path.join(root,"source"),candidate=path.join(root,"candidate"),outputDirectory=path.join(root,"out"),reportPath=path.join(root,"report.json");
 const file="data/canonical-fixtures/"+day+"/eng.1.json";
 const git=(cwd,...args)=>execFileSync("git",args,{cwd,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
 const write=(repo,rows)=>fs.writeFileSync(path.join(repo,file),JSON.stringify({dayKey:day,leagueSlug:"eng.1",fixtures:rows})+"\n");
 try{
  fs.mkdirSync(source);git(source,"init","-q");git(source,"config","user.name","Test");git(source,"config","user.email","test@invalid");
  git(source,"config","core.autocrlf","false");fs.mkdirSync(path.dirname(path.join(source,file)),{recursive:true});
  write(source,[held,eligible]);fs.writeFileSync(path.join(source,"data/fixtures.json"),JSON.stringify({fixtures:[held,eligible]})+"\n");
  git(source,"add",".");git(source,"commit","-qm","base");
  const head=git(source,"rev-parse","HEAD");
  fs.writeFileSync(reportPath,JSON.stringify(report));const reportBytes=fs.readFileSync(reportPath);
  git(source,"clone","--quiet","--no-local",source,candidate);git(candidate,"checkout","--detach",head);
  const live={...eligible,status:"LIVE"};
  write(candidate,[held,live]);
  const runtimeFile="data/fixtures.json";
  const normalized={...live,matchKey:null,state:"staging",source:"canonical-fixtures",
    sources:{canonicalFixtures:{sourceFile:"canonical-fixtures/"+day+"/eng.1.json",syncedAt:"2026-12-01T10:00:00.000Z"}},
    meta:{canonicalFixtureSync:true}};
  fs.writeFileSync(path.join(candidate,runtimeFile),JSON.stringify({fixtures:[held,normalized]})+"\n");
  const m=persistIsolatedTruthCandidate({candidate,head,day,paths:[file,runtimeFile],reportBytes,outputDirectory});
  const args={source,day,reportPath,inputDirectory:outputDirectory};
  const verified=verifyIsolatedTruthCandidate(args);
  assert.equal(verified.status,"ISOLATED_TRUTH_BUNDLE_VERIFIED");
  assert.equal(verified.candidateCommit,m.candidateCommit);
  assert.equal(verified.protectedCount,1);
  assert.equal(verified.runtimeSemantics.status,"ISOLATED_RUNTIME_SEMANTICS_VERIFIED");
  assert.equal(verified.authority.publication,false);
  const mp=path.join(outputDirectory,"candidate-manifest.json"),original=fs.readFileSync(mp);
  for(const mutate of [x=>x.reportSha256="0".repeat(64),x=>x.bundleSha256="0".repeat(64),x=>x.files[0].sha256="0".repeat(64),x=>x.authority.productionWrite=true]){
   const bad=JSON.parse(original);mutate(bad);fs.writeFileSync(mp,JSON.stringify(bad));
   assert.throws(()=>verifyIsolatedTruthCandidate(args),/isolated_truth_verifier/);
  }
  fs.writeFileSync(mp,original);
  const staleout=path.join(root,"staleout");
  git(candidate,"checkout","--detach",head);
  git(candidate,"branch","-D","isolated-truth-candidate");
  write(candidate,[held,live]);
  persistIsolatedTruthCandidate({candidate,head,day,paths:[file],reportBytes,outputDirectory:staleout});
  assert.throws(()=>verifyIsolatedTruthCandidate({...args,inputDirectory:staleout}),/isolated_runtime_semantics/);
  const badout=path.join(root,"badout");
  git(candidate,"checkout","--detach",head);
  git(candidate,"branch","-D","isolated-truth-candidate");
  write(candidate,[{...held,status:"LIVE"},eligible]);
  persistIsolatedTruthCandidate({candidate,head,day,paths:[file],reportBytes,outputDirectory:badout});
  assert.throws(()=>verifyIsolatedTruthCandidate({...args,inputDirectory:badout}),/protected_row_changed_or_missing/);
  assert.equal(git(source,"rev-parse","HEAD"),head);assert.equal(git(source,"status","--porcelain"),"");
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
