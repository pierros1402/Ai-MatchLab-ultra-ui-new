import test from "node:test";
import assert from "node:assert/strict";
import {buildExactProviderIsolationBoundary,verifyIsolatedLeagueReplacement} from "./exact-provider-isolation-boundary.js";
const dayKey="2026-12-01";
const row=(canonicalId,native)=>({canonicalId,matchId:canonicalId,dayKey,leagueSlug:"test.1",source:"flashscore",sourceMatchId:native,providerIds:{flashscore:native},status:"PRE",scoreHome:null,scoreAway:null});
const rows=[row("blocked","native01"),row("open","native02")];
const report={schema:"ai-matchlab.exact-provider-conflict-report.v1",dayKey,status:"BLOCKED_PENDING_EVIDENCE",writeRequested:true,candidateWriteCount:0,writesApplied:0,runErrors:[],authority:{canonicalIdentityMutation:false,fixtureSuppression:false,publication:false},fixtureQuarantineCandidates:[{canonicalId:"blocked",disposition:"HOLD_FOR_INDEPENDENT_EVIDENCE",errors:[{canonicalId:"blocked",error:"exact_match_page_identity_conflict",expected:{providerFixtureId:"native01"}}]}]};
const build=(r=report,rs=rows)=>buildExactProviderIsolationBoundary({dayKey,report:r,rows:rs});
test("protected row remains unchanged while unrelated authoritative candidate can advance",()=>{
 const guard=build(),candidate=structuredClone(rows);
 candidate[1].status="FT";candidate[1].scoreHome=2;candidate[1].scoreAway=1;
 const result=guard.verifyCandidateRows(candidate);
 assert.equal(result.ok,true);assert.deepEqual(guard.protectedCanonicalIds,["blocked"]);
 assert.deepEqual(result.authority,{canonicalWrite:false,settlement:false,publication:false});
});
test("blocked row cannot be mutated, removed, replaced or duplicated",()=>{
 const guard=build();
 for(const mutate of [
  rs=>{rs[0].status="FT"},
  rs=>{rs[0].scoreHome=0},
  rs=>{rs[0].kickoffUtc="2026-12-01T12:00Z"},
  rs=>{rs.shift()},
  rs=>{rs[0].canonicalId=rs[0].matchId="new"},
  rs=>{rs.push(structuredClone(rs[0]))},
  rs=>{rs[1].providerIds.flashscore="native01"},
  rs=>{rs[1].sourceMatchId="native01"}
 ]){const candidate=structuredClone(rows);mutate(candidate);assert.throws(()=>guard.verifyCandidateRows(candidate),/exact_provider_isolation:/);}
});
test("invalid or unbound conflict reports and ambiguous aliases deny isolation",()=>{
 for(const mutate of [
  r=>{r.dayKey="2026-12-02"},
  r=>{r.runErrors.push({error:"transport"})},
  r=>{r.writesApplied=1},
  r=>{r.authority.publication=true},
  r=>{r.fixtureQuarantineCandidates[0].canonicalId="unknown"},
  r=>{r.fixtureQuarantineCandidates[0].errors[0].expected.providerFixtureId="wrong"},
  r=>{r.fixtureQuarantineCandidates[0].errors[0].error="unknown"},
  r=>{r.fixtureQuarantineCandidates.push(structuredClone(r.fixtureQuarantineCandidates[0]))}
 ]){const copy=structuredClone(report);mutate(copy);assert.throws(()=>build(copy),/exact_provider_isolation:/);}
 const ambiguous=structuredClone(rows);ambiguous[1].providerIds.flashscore="native01";
 assert.throws(()=>build(report,ambiguous),/ambiguous_protected_alias/);
});
test("boundary owns its frozen baseline and rejects later caller mutation",()=>{
 const input=structuredClone(rows),guard=build(report,input);
 input[0].status="FT";
 assert.throws(()=>guard.verifyCandidateRows(input),/protected_row_changed_or_missing/);
 assert.equal(guard.verifyCandidateRows(rows).ok,true);
});


test("whole-day league replacement guard checks protected rows and aliases across leagues",()=>{
 const initial=structuredClone(rows);initial[1].leagueSlug="other.1";
 const guard=build(report,initial);
 assert.equal(guard.isProtected(initial[0]),true);
 assert.equal(guard.isProtected(initial[1]),false);
 const next={...initial[1],status:"FT",scoreHome:1,scoreAway:0};
 assert.equal(verifyIsolatedLeagueReplacement(guard,initial,"other.1",[next]).ok,true);
 assert.throws(()=>verifyIsolatedLeagueReplacement(guard,initial,"test.1",[]),/protected_row_changed_or_missing/);
 assert.throws(()=>verifyIsolatedLeagueReplacement(guard,initial,"other.1",[{...next,sourceId:"native01"}]),/protected_alias_changed/);
 assert.throws(()=>verifyIsolatedLeagueReplacement(guard,initial,"other.1",[initial[0]]),/invalid_league_replacement/);
 assert.throws(()=>verifyIsolatedLeagueReplacement(guard,initial,"test.1",[{...initial[0],scoreHome:1}]),/protected_row_changed_or_missing/);
});
