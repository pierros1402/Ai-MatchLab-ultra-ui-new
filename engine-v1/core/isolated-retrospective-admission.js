import {createHash} from "node:crypto";
import {isDeepStrictEqual as equal} from "node:util";
import {replayHistoricalFeed} from "./isolated-historical-feed-evidence.js";
import {buildExactProviderIsolationBoundary} from "./exact-provider-isolation-boundary.js";
const fail=r=>{throw Error("retrospective_admission:"+r);};
const sha=b=>createHash("sha256").update(b).digest("hex");
const authority=()=>({productionWrite:false,publication:false,settlement:false});
const nativeId=x=>typeof x==="string"&&x.length>0&&x.trim()===x;

// Pure diagnostic plan. No mutation, no new final-result artifact, and no
// substitution of retrospective observations for same-day observations.
export function planRetrospectiveAdmission({day,evidence,reportBytes,rows,existingFinals}){
 if(!Buffer.isBuffer(reportBytes)||!(existingFinals instanceof Map))fail("invalid_input");
 const boundary=buildExactProviderIsolationBoundary({dayKey:day,report:JSON.parse(reportBytes),rows});
 const replay=replayHistoricalFeed(evidence,day),byNative=new Map(),owners=new Map();
 for(const row of rows){
  const aliases=new Set([row.providerIds?.flashscore,...(row.source==="flashscore"?[row.sourceId,row.sourceMatchId]:[])].filter(nativeId));
  for(const id of aliases){const ids=owners.get(id)||new Set();ids.add(row.canonicalId);owners.set(id,ids);}
 }
 for(const o of replay.observations){const list=byNative.get(o.matchId)||[];list.push(o);byNative.set(o.matchId,list);}
 const admitted=[],held=[],existing=[];
 for(const row of [...rows].sort((a,b)=>a.canonicalId.localeCompare(b.canonicalId))){
  const cid=row.canonicalId,hold=reason=>held.push({canonicalId:cid,reason});
  if(boundary.isProtected(row)){hold("PROTECTED_CANONICAL_ID");continue;}
  if(existingFinals.has(cid)){
   const bytes=existingFinals.get(cid);
   if(!Buffer.isBuffer(bytes))fail("invalid_existing_final");
   existing.push({canonicalId:cid,sha256:sha(bytes)});continue;
  }
  const id=row.providerIds?.flashscore,pair=row.providerTeamIds?.flashscore;
  if(!nativeId(id)||!nativeId(pair?.home)||!nativeId(pair?.away)){hold("MISSING_EXACT_IDENTITY");continue;}
  if(owners.get(id)?.size!==1){hold("AMBIGUOUS_NATIVE_ID");continue;}
  const observations=byNative.get(id)||[],first=observations[0];
  if(!first){hold("MISSING_OBSERVATION");continue;}
  if(!replay.dayRows.includes(first)||!observations.every(o=>o.homeProviderTeamId===pair.home&&o.awayProviderTeamId===pair.away&&o.kickoffUtc===row.kickoffUtc&&o.finished===true&&o.playedFinal===true&&o.nonPlayedTerminal===false&&Number.isInteger(o.scoreHome)&&o.scoreHome>=0&&Number.isInteger(o.scoreAway)&&o.scoreAway>=0&&o.scoreHome===first.scoreHome&&o.scoreAway===first.scoreAway)){hold("OBSERVATION_NOT_EXACT_FINAL");continue;}
  const status=[row.rawStatus,row.statusType,row.status,row.phase].map(x=>String(x||"").toUpperCase());
  if(status.some(s=>/POSTPON|CANCEL|ABANDON|SUSPEND|AWARD|WALKOVER/.test(s))){hold("CANONICAL_NONPLAYED_OR_SPECIAL");continue;}
  const terminal=status.some(s=>["FT","STATUS_FINAL","STATUS_FULL_TIME","FINAL","FINISHED","STATUS_FINAL_AET","STATUS_FINAL_PEN"].includes(s));
  if(terminal&&(row.scoreHome!==first.scoreHome||row.scoreAway!==first.scoreAway)){hold("CANONICAL_TERMINAL_CONFLICT");continue;}
  admitted.push({canonicalId:cid,leagueSlug:row.leagueSlug,providerFixtureId:id,homeProviderTeamId:pair.home,awayProviderTeamId:pair.away,kickoffUtc:first.kickoffUtc,scoreHome:first.scoreHome,scoreAway:first.scoreAway,observationCount:observations.length,observedAt:evidence.observedAt,canonicalAlreadyTerminal:terminal});
 }
 boundary.verifyCandidateRows(rows);
 if(admitted.length+held.length+existing.length!==rows.length)fail("partition");
 return {schema:"ai-matchlab.retrospective-admission-plan.v1",dayKey:day,rawSha256:evidence.sha256,reportSha256:sha(reportBytes),canonicalRowsSha256:sha(Buffer.from(JSON.stringify(rows))),protectedCanonicalIds:boundary.protectedCanonicalIds,admitted,held,existing,authority:authority(),fullOperationalCoverage:false};
}
export function verifyRetrospectiveAdmission(plan,input){
 const rebuilt=planRetrospectiveAdmission(input);
 if(!equal(plan,rebuilt))fail("independent_plan_mismatch");
 return {status:"RETROSPECTIVE_ADMISSION_PLAN_VERIFIED",admittedCount:rebuilt.admitted.length,heldCount:rebuilt.held.length,existingCount:rebuilt.existing.length,authority:authority()};
}
