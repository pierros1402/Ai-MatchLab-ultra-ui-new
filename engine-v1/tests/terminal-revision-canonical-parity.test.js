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
