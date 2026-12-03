import test from "node:test";
import assert from "node:assert/strict";
import {partitionIsolatedFinalTargets,writeIsolatedNewFinal} from "./export-verified-final-results-day.js";
const dayKey="2026-12-01";
const a={canonicalId:"a",matchId:"a",dayKey,leagueSlug:"test.1",source:"flashscore",providerIds:{flashscore:"provider-a"}};
const b={...a,canonicalId:"b",matchId:"b",providerIds:{flashscore:"provider-b"}};
const report={schema:"ai-matchlab.exact-provider-conflict-report.v1",dayKey,status:"BLOCKED_PENDING_EVIDENCE",writeRequested:false,writesApplied:0,candidateWriteCount:0,runErrors:[],authority:{canonicalIdentityMutation:false,fixtureSuppression:false,publication:false},fixtureQuarantineCandidates:[{canonicalId:"a",disposition:"HOLD_FOR_INDEPENDENT_EVIDENCE",errors:[{canonicalId:"a",error:"independent_provider_observation_conflict",providerFixtureId:"provider-a"}]}]};
const target=r=>({canonicalId:r.canonicalId,matchId:r.matchId,canonicalFixture:r});
test("settlement partition holds exact fixture and provider aliases",()=>{
 const alias={canonicalId:"other",matchId:"other",providerMatchId:"provider-a"};
 const result=partitionIsolatedFinalTargets({dayKey,report,rows:[a,b],targets:[target(a),alias,target(b)]});
 assert.deepEqual(result.held,[target(a),alias]);
 assert.deepEqual(result.eligible,[target(b)]);
 assert.deepEqual(result.heldIds,["a"]);
});
test("settlement partition rejects unbound targets and invalid report",()=>{
 assert.throws(()=>partitionIsolatedFinalTargets({dayKey,report,rows:[a,b],targets:[{matchId:"unbound"}]}),/unbound_target/);
 assert.throws(()=>partitionIsolatedFinalTargets({dayKey,report:{...report,writesApplied:1},rows:[a,b],targets:[]}),/invalid_report/);
});

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
test("isolated final creation never overwrites an existing artifact",()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"aiml-final-isolation-"));
 try{
  const file=path.join(dir,"b.json");
  const payload={matchId:"b",scoreKey:"2-1",verifiedFinalTruth:true};
  writeIsolatedNewFinal(file,payload);
  const bytes=fs.readFileSync(file);
  assert.deepEqual(JSON.parse(bytes),payload);
  assert.throws(()=>writeIsolatedNewFinal(file,{...payload,scoreKey:"0-0"}),/EEXIST/);
  assert.deepEqual(fs.readFileSync(file),bytes);
  assert.deepEqual(fs.readdirSync(dir),["b.json"]);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
