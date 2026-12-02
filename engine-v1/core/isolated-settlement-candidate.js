import {isDeepStrictEqual as equal} from "node:util";
const fail=reason=>{throw Error("isolated_settlement_candidate:"+reason);};
export function assertIsolatedSettlementResult(result,day,held){
 const i=result?.exactProviderIsolation;
 if(result?.dayKey!==day||result.ok!==false||result.truthComplete!==false||
   i?.status!=="SETTLEMENT_ISOLATION_NEW_FINALS_ONLY"||i.backlogPreserved!==true||
   i.existingFinalsPreserved!==true||i.authority?.settlement!==true||i.authority?.publication!==false||
   !equal([...i.heldCanonicalIds].sort(),[...held].sort())||
   result.finalScoreConflictBacklog!==null||
   !Array.isArray(result.written)||result.summary?.written!==result.written.length||
   !["retracted","correctedPenaltyScores","correctedTerminalScores"].every(k=>Array.isArray(result[k])&&result[k].length===0))
   fail("invalid_export_result");
 return true;
}
export function verifyNewFinalInventory({day,before,after,canonicalRows,held,written}){
 const prefix="data/final-results/"+day+"/",ids=new Set(held),canonical=new Map(canonicalRows.map(r=>[r.canonicalId,r]));
 for(const [name,bytes] of before)if(!after.has(name)||!after.get(name).equals(bytes))fail("existing_final_changed");
 const added=[];
 for(const [name,bytes] of after){
  if(before.has(name))continue;
  if(!name.startsWith(prefix)||!/^[A-Za-z0-9._~-]+\.json$/u.test(name.slice(prefix.length))||name.includes(".."))fail("invalid_path");
  const cid=name.slice(prefix.length,-5),row=canonical.get(cid),payload=JSON.parse(bytes);
  if(!row||ids.has(cid)||payload.matchId!==cid||payload.dayKey!==day||
    payload.schema!=="ai-matchlab.verified-final-result.v1"||payload.verifiedFinalTruth!==true||
    payload.leagueSlug!==row.leagueSlug||!Number.isInteger(payload.scoreHome)||payload.scoreHome<0||
    !Number.isInteger(payload.scoreAway)||payload.scoreAway<0||
    payload.scoreKey!==payload.scoreHome+"-"+payload.scoreAway||
    !Array.isArray(payload.sources)||!payload.sources.length)fail("invalid_new_final");
  added.push(cid);
 }
 const declared=written.map(row=>row.matchId).sort();
 if(!equal(added.sort(),declared))fail("write_inventory_mismatch");
 return Object.freeze({ok:true,status:"ISOLATED_NEW_FINALS_VERIFIED",newFinalCount:added.length,existingFinalCount:before.size,
   authority:{productionWrite:false,publication:false}});
}
