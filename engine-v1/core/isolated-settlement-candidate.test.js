import test from "node:test";
import assert from "node:assert/strict";
import {verifyNewFinalInventory,assertIsolatedSettlementResult,verifyIsolatedFinalProvenance} from "./isolated-settlement-candidate.js";
const day="2026-12-01",prefix="data/final-results/"+day+"/";
const canonicalRows=[{canonicalId:"held",leagueSlug:"eng.1"},{canonicalId:"eligible",leagueSlug:"eng.1"}];
const payload={schema:"ai-matchlab.verified-final-result.v1",verifiedFinalTruth:true,matchId:"eligible",dayKey:day,leagueSlug:"eng.1",scoreHome:2,scoreAway:1,scoreKey:"2-1",sources:[{provider:"flashscore"}]};
const buf=x=>Buffer.from(JSON.stringify(x));
test("new finals only, exact inventory, existing bytes immutable",()=>{
 const before=new Map([[prefix+"held.json",buf({existing:true})]]);
 const after=new Map([...before,[prefix+"eligible.json",buf(payload)]]);
 const args={day,before,after,canonicalRows,held:["held"],written:[{matchId:"eligible"}]};
 assert.equal(verifyNewFinalInventory(args).newFinalCount,1);
 for(const bad of [
 new Map([[prefix+"eligible.json",buf(payload)]]),
 new Map([...after,[prefix+"held.json",buf({changed:true})]]),
 new Map([...before,[prefix+"eligible.json",buf({...payload,scoreHome:0})]]),
 new Map([...before,[prefix+"unknown.json",buf(payload)]])])
 assert.throws(()=>verifyNewFinalInventory({...args,after:bad}),/isolated_settlement_candidate/);
 assert.throws(()=>verifyNewFinalInventory({...args,written:[]}),/write_inventory_mismatch/);
});
test("isolated exporter cannot retract or rewrite existing finals",()=>{
 const result={dayKey:day,ok:false,truthComplete:false,exactProviderIsolation:{status:"SETTLEMENT_ISOLATION_NEW_FINALS_ONLY",heldCanonicalIds:["held"],backlogPreserved:true,existingFinalsPreserved:true,authority:{settlement:true,publication:false}},finalScoreConflictBacklog:null,written:[],summary:{written:0},retracted:[],correctedPenaltyScores:[],correctedTerminalScores:[]};
 assert.equal(assertIsolatedSettlementResult(result,day,["held"]),true);
 assert.throws(()=>assertIsolatedSettlementResult({...result,retracted:[{}]},day,["held"]),/invalid_export_result/);
});

test("strict provenance binds exact native provider, terminal score and observation",()=>{
 const kickoffUtc=day+"T12:00:00.000Z";
 const row={canonicalId:"eligible",source:"flashscore",providerIds:{flashscore:"native123"},status:"FT",scoreHome:2,scoreAway:1,kickoffUtc};
 const method="canonical_flashscore_terminal_final";
 const good={...payload,date:day,source:method,kickoffUtc,homeScore:2,awayScore:1,
 finalScore:{homeScore:2,awayScore:1,scoreKey:"2-1"},finalTruthVerdict:"verified_final_result",
 verification:{method,verdict:"verified_final_result"},settlement:{state:"verified_final_result"},sourceCount:1,independentSourceCount:1,
 sources:[{provider:"flashscore",providerMatchId:"native123",canonicalId:"eligible",scoreHome:2,scoreAway:1,scoreKey:"2-1",kickoffUtc,terminalObservedAt:day+"T14:00:00.000Z"}]};
 assert.equal(verifyIsolatedFinalProvenance(good,row,day),true);
 for(const mutate of [x=>x.sources[0].providerMatchId="wrong",x=>x.sources[0].terminalObservedAt=day+"T10:00:00.000Z",x=>x.sources[0].scoreHome=0,x=>x.finalScore.scoreKey="0-0",x=>x.sourceCount=2]){
  const bad=structuredClone(good);mutate(bad);assert.throws(()=>verifyIsolatedFinalProvenance(bad,row,day),/provenance_/);
 }
 assert.throws(()=>verifyIsolatedFinalProvenance(good,{...row,status:"PRE"},day),/canonical_terminal_score/);
 assert.throws(()=>verifyIsolatedFinalProvenance(good,{...row,rawStatus:"POSTPONED"},day),/canonical_terminal_score/);
});
