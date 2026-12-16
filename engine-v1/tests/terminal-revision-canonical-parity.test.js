import test from "node:test";
import assert from "node:assert/strict";
import { terminalRevisionCanonicalParity as verify } from "../jobs/export-verified-final-results-day.js";
const dayKey="2026-10-10", id="cid_ukr1_test_20261010", native="native1";
function fixture() {
  const row={canonicalId:id,matchId:id,source:"flashscore",providerIds:{flashscore:native},status:"FT",dayKey,leagueSlug:"ukr.1",homeTeam:"Home",awayTeam:"Away",kickoffUtc:dayKey+"T10:00:00Z",scoreHome:3,scoreAway:1};
  return {dayKey,target:{matchId:id},rows:[row],replacementPayload:{...row,verifiedFinalTruth:true,terminalScoreRevision:{state:"APPLIED",provider:"flashscore",providerMatchId:native,correctedScore:"3-1"}}};
}
test("exact canonical parity permits revision",()=>assert.equal(verify(fixture()).ok,true));
test("stale canonical score blocks revision without mutation",()=>{const x=fixture();x.rows[0].scoreHome=0;x.rows[0].scoreAway=0;const before=structuredClone(x);assert.equal(verify(x).reason,"terminal_revision_canonical_score_parity_required");assert.deepEqual(x,before);});
test("duplicate native claim blocks revision",()=>{const x=fixture();x.rows.push({...x.rows[0],canonicalId:"other"});assert.equal(verify(x).ok,false);});
test("nonterminal, swapped names, wrong kickoff, missing score and unverified result block revision",()=>{for(const mutate of [x=>x.rows[0].status="PRE",x=>x.rows[0].homeTeam="Away",x=>x.rows[0].kickoffUtc=dayKey+"T11:00:00Z",x=>x.rows[0].scoreHome=null,x=>x.replacementPayload.verifiedFinalTruth=false]){const x=fixture();mutate(x);assert.equal(verify(x).ok,false);}});

import { planTerminalRevisionCanonicalSync as plan, applyTerminalRevisionCanonicalSync as apply } from "../jobs/export-verified-final-results-day.js";
function syncFixture(){
  const x=fixture();
  x.target.kickoffUtc=x.rows[0].kickoffUtc;
  x.target.canonicalFixture={...x.rows[0],sourceId:native};
  x.replacementPayload.sources=[{provider:"flashscore",providerMatchId:native,playedFinal:true,scoreHome:3,scoreAway:1}];
  Object.assign(x.replacementPayload.terminalScoreRevision,{previousScore:"0-0",observationCount:2,stableForMs:240000});
  x.existingArtifact={...x.replacementPayload,scoreHome:0,scoreAway:0,sources:[{provider:"flashscore",providerMatchId:native,playedFinal:true,scoreHome:0,scoreAway:0}]};
  delete x.existingArtifact.terminalScoreRevision;
  x.rows[0].scoreHome=0;x.rows[0].scoreAway=0;
  return x;
}
test("qualified revision plans canonical correction with preserved prior score",()=>{
  const x=syncFixture(),before=structuredClone(x);
  const p=plan(x);assert.equal(p.ok,true);assert.equal(p.needsCanonicalWrite,true);
  assert.equal(p.row.scoreHome,3);assert.equal(p.row.scoreAway,1);
  assert.equal(p.row.terminalScoreRevisionHistory[0].previousCanonicalScore,"0-0");
  assert.deepEqual(x,before);
});
test("unexpected prior score, insufficient stability and missing played evidence fail closed",()=>{
  for(const mutate of [x=>x.rows[0].scoreHome=2,x=>x.replacementPayload.terminalScoreRevision.observationCount=1,x=>x.replacementPayload.sources[0].playedFinal=false]){
    const x=syncFixture();mutate(x);assert.equal(plan(x).ok,false);
  }
});
test("canonical-first interruption retries without repeating canonical mutation",()=>{
  const x=syncFixture();let partition={dayKey,leagueSlug:"ukr.1",fixtures:[...x.rows,{canonicalId:"unrelated",scoreHome:5}]};
  let final=structuredClone(x.existingArtifact),cw=0,fw=0;
  const args={...x,finalPath:"unused",write:true,readRows:()=>structuredClone(partition.fixtures),readPartition:()=>structuredClone(partition),writePartition:(p,d)=>{cw++;partition=structuredClone(d);},readFinal:()=>structuredClone(final),writeFinal:()=>{throw Error("interrupted");}};
  assert.throws(()=>apply(args),/interrupted/);assert.equal(cw,1);assert.deepEqual(final,x.existingArtifact);
  assert.equal(apply({...args,writeFinal:(p,d)=>{fw++;final=structuredClone(d);}}).ok,true);
  assert.equal(cw,1);assert.equal(fw,1);assert.deepEqual(final,x.replacementPayload);
  assert.deepEqual(partition.fixtures[1],{canonicalId:"unrelated",scoreHome:5});
  assert.equal(partition.fixtures[0].terminalScoreRevisionHistory.length,1);
});
test("dry run performs no writes; final drift rejects before canonical write",()=>{
  const x=syncFixture();const forbidden=()=>{throw Error("unexpected write");};
  const args={...x,finalPath:"unused",readRows:()=>x.rows,writePartition:forbidden,writeFinal:forbidden};
  assert.equal(apply(args).ok,true);
  assert.equal(apply({...args,write:true,readFinal:()=>({unexpected:true})}).reason,"terminal_revision_final_baseline_drift");
});

import { inspectPlayedFinalScoreParity as inspect } from "../jobs/promote-verified-final-truth-to-canonical-day.js";
test("played final parity diagnostic reports old terminal score without modifying truth",()=>{
  const x=fixture();x.replacementPayload.finalTruthVerdict="verified_final_result";
  x.rows[0].statusType="STATUS_FINAL";x.rows[0].rawStatus="STATUS_FINAL";
  x.rows[0].scoreHome=0;x.rows[0].scoreAway=0;
  const before=structuredClone(x);
  assert.deepEqual(inspect(x.rows[0],x.replacementPayload),{checked:true,ok:false,reason:"played_final_score_parity_mismatch",canonicalScore:"0-0",verifiedScore:"3-1"});
  assert.deepEqual(x,before);
  x.rows[0].scoreHome=3;x.rows[0].scoreAway=1;
  assert.deepEqual(inspect(x.rows[0],x.replacementPayload),{checked:true,ok:true});
  x.replacementPayload.verifiedFinalTruth=false;
  assert.deepEqual(inspect(x.rows[0],x.replacementPayload),{checked:false});
});
