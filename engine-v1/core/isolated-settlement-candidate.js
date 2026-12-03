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

// Strict independent evidence check against the imported canonical row.
// This lane deliberately refuses score normalization and feed-only finals
// until their independent raw observation evidence is retained and replayed.
export function verifyIsolatedFinalProvenance(payload,row,day){
 const bad=reason=>fail("provenance_"+reason);
 const method=payload?.source;
 if(!["canonical_espn_terminal_final","canonical_flashscore_terminal_final","terminal_score_sources_converged","flashscore_same_day_exact_team_match"].includes(method))bad("unsupported_method");
 const providers=new Set();
 const score=payload.scoreKey;
 if(payload.date!==day||payload.dayKey!==day||payload.matchId!==row.canonicalId||
   payload.verification?.method!==method||payload.verification?.verdict!=="verified_final_result"||
   payload.finalTruthVerdict!=="verified_final_result"||payload.settlement?.state!=="verified_final_result"||
   payload.homeScore!==payload.scoreHome||payload.awayScore!==payload.scoreAway||
   payload.finalScore?.homeScore!==payload.scoreHome||payload.finalScore?.awayScore!==payload.scoreAway||
   payload.finalScore?.scoreKey!==score)bad("payload_binding");
 const kickoff=row.kickoffUtc;
 if(typeof kickoff!=="string"||!Number.isFinite(Date.parse(kickoff))||
    new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Athens",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(kickoff))!==day||
    payload.kickoffUtc!==kickoff)bad("kickoff");
 // Require already verified canonical terminal truth, not a time heuristic.
 const status=[row.rawStatus,row.statusType,row.status,row.phase].map(x=>String(x||"").toUpperCase());
 if(!status.some(s=>["FT","STATUS_FINAL","STATUS_FULL_TIME","FINAL","FINISHED","STATUS_FINAL_AET","STATUS_FINAL_PEN"].includes(s))||
    status.some(s=>/POSTPON|CANCEL|ABANDON|SUSPEND|AWARD|WALKOVER/.test(s))||
    row.scoreHome!==payload.scoreHome||row.scoreAway!==payload.scoreAway)bad("canonical_terminal_score");
 if(!Array.isArray(payload.sources)||payload.sources.length!==(method==="terminal_score_sources_converged"?2:1)||
    payload.sourceCount!==payload.sources.length||payload.independentSourceCount!==payload.sources.length)bad("source_count");
 for(const source of payload.sources){
  const provider=source.provider,native=source.providerMatchId;
  const accepted=new Set([row.providerIds?.[provider],...(row.source===provider?[row.sourceId,row.sourceMatchId]:[])].filter(x=>typeof x==="string"&&x));
  if(!["espn","flashscore"].includes(provider)||providers.has(provider)||!accepted.has(native)||
     source.scoreHome!==payload.scoreHome||source.scoreAway!==payload.scoreAway||source.scoreKey!==score||
     source.kickoffUtc!==kickoff)bad("source_identity_or_score");
  providers.add(provider);
  if(source.canonicalId!==undefined){
   if(source.canonicalId!==row.canonicalId||typeof source.terminalObservedAt!=="string"||
      !Number.isFinite(Date.parse(source.terminalObservedAt))||Date.parse(source.terminalObservedAt)<Date.parse(kickoff))bad("terminal_observation");
  }else if(method==="flashscore_same_day_exact_team_match"&&
      (source.finished!==true||source.playedFinal!==true||source.nonPlayedTerminal===true))bad("feed_terminal");
 }
 if(method==="canonical_espn_terminal_final"&&!providers.has("espn")||
    method==="canonical_flashscore_terminal_final"&&!providers.has("flashscore")||
    method==="flashscore_same_day_exact_team_match"&&!providers.has("flashscore")||
    method==="terminal_score_sources_converged"&&(!providers.has("espn")||!providers.has("flashscore")))bad("provider_method");
 return true;
}
