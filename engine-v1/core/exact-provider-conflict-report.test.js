import test from "node:test";
import assert from "node:assert/strict";
import {buildExactProviderConflictReport as build} from "./exact-provider-conflict-report.js";
const base={dayKey:"2026-12-01",errors:[],writeRequested:true,candidateWriteCount:2,writesApplied:0};
test("unresolved fixtures are grouped without any suppression or publication authority",()=>{
 const errors=[{canonicalId:"b",error:"exact_match_page_identity_conflict"},{canonicalId:"a",error:"independent_provider_observation_conflict"},{canonicalId:"b",error:"exact_espn_event_identity_conflict"}];
 const r=build({...base,errors});
 assert.equal(r.status,"BLOCKED_PENDING_EVIDENCE");
 assert.deepEqual(r.fixtureQuarantineCandidates.map(x=>x.canonicalId),["a","b"]);
 assert.equal(r.fixtureQuarantineCandidates[1].errors.length,2);
 assert.deepEqual(r.authority,{canonicalIdentityMutation:false,fixtureSuppression:false,publication:false});
 assert.equal(r.writesApplied,0);
});
test("run-wide failures do not invent fixture identities",()=>{
 const e={error:"independent_kickoff_feed_unavailable"};
 const r=build({...base,errors:[e]});
 assert.deepEqual(r.runErrors,[e]);
 assert.deepEqual(r.fixtureQuarantineCandidates,[]);
});
test("candidate counts and actual writes remain separate",()=>{
 const r=build({...base,writesApplied:2});
 assert.equal(r.status,"NO_RECONCILIATION_ERRORS");
 assert.equal(r.writesApplied,2);
 assert.throws(()=>build({...base,errors:[{error:"blocked"}],writesApplied:1}),/invalid_exact_provider_conflict_report/);
 assert.throws(()=>build({...base,writeRequested:false,writesApplied:1}),/invalid_exact_provider_conflict_report/);
 assert.throws(()=>build({...base,writesApplied:3}),/invalid_exact_provider_conflict_report/);
 assert.throws(()=>build({...base,errors:[{}]}),/invalid_exact_provider_conflict_entry/);
});
