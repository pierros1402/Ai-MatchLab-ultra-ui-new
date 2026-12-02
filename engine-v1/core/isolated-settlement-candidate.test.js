import test from "node:test";
import assert from "node:assert/strict";
import {verifyNewFinalInventory,assertIsolatedSettlementResult} from "./isolated-settlement-candidate.js";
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
