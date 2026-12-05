import fs from "node:fs";
import path from "node:path";
import { athensDayKey, athensDayFromKickoff } from "../core/daykey.js";
import { buildMatchKey } from "../core/normalize.js";
import { parseFlashscoreExactKickoffPage, validateEspnExactKickoffEvidence } from "../core/exact-provider-kickoff-evidence.js";
import { classifyOrderedIdentityConfirmation, classifyExactReversedUrlRecovery } from "../core/exact-provider-ordered-identity-confirmation.js";
import { fetchIdentityConfirmationFixturesSource2 } from "../adapters/source2.js";
import { buildExactProviderConflictReport } from "../core/exact-provider-conflict-report.js";
import { fetchExactProviderEvidence } from "../core/exact-provider-transport-recovery.js";
import { classifyProviderObservations } from "../core/provider-observation-conflicts.js";
import { fetchFlashscoreFixtures } from "../odds/flashscore-fixtures-source.js";
import { resolveFlashscoreCompetitionIdentity } from "../core/flashscore-competition-identity.js";
import { isDisabledLeague } from "../source-discovery/disabled-leagues.js";
import { createRecoveryBindingJournal } from "../storage/recovery-binding-journal.js";
import { resolveDataPath } from "../storage/data-root.js";
const day=process.argv[2]||athensDayKey(),write=process.argv.includes("--write");
if(!/^\d{4}-\d{2}-\d{2}$/.test(day))throw Error("invalid_kickoff_reconciliation_day");
const offset=Math.round((Date.parse(day+"T12:00Z")-Date.parse(athensDayKey()+"T12:00Z"))/86400000);
const feed=await fetchFlashscoreFixtures({offsets:[offset],preserveObservations:true});
function emitConflictReport(errors,candidateWriteCount,writesApplied){
 const report=buildExactProviderConflictReport({dayKey:day,errors,writeRequested:write,candidateWriteCount,writesApplied});
 if(process.env.RUNNER_TEMP && process.env.GITHUB_ACTIONS==="true")
  fs.writeFileSync(path.join(process.env.RUNNER_TEMP,"exact-provider-conflict-report.json"),JSON.stringify(report,null,2)+"\n");
 return report;
}
if(feed.ok!==true){
 emitConflictReport([{error:"independent_kickoff_feed_unavailable",attempts:feed.attempts}],0,0);
 throw Error("independent_kickoff_feed_unavailable");
}
const {accepted,conflicts}=classifyProviderObservations(feed.observations.map(raw=>({
 providerFixtureId:String(raw.matchId||""),competitionId:String(raw.leagueId||raw.tournamentId||raw.competitionId||""),
 homeTeamId:raw.homeProviderTeamId,awayTeamId:raw.awayProviderTeamId,kickoffUtc:raw.kickoffUtc,raw
})));
const independentByLeague=new Map();
const root=resolveDataPath("canonical-fixtures",day),changed=[],verified=[],errors=[],pendingWrites=[];
for(const file of fs.readdirSync(root).filter(f=>f.endsWith(".json")).sort()){
 const pathname=path.join(root,file),before=fs.readFileSync(pathname),payload=JSON.parse(before.toString("utf8"));let dirty=false;
 payload.fixtures=(payload.fixtures||[]).map(c=>({...c}));
 for(const c of payload.fixtures){
  const id=String(c.providerIds?.flashscore||"");
  if(isDisabledLeague(c.leagueSlug)||c.hasConflict||c.providerTeamIdentityConflict)continue;
  if(conflicts.has(id)){
   const conflict=conflicts.get(id);
   errors.push({canonicalId:c.canonicalId,providerFixtureId:id,error:"independent_provider_observation_conflict",
    identityConflicts:conflict.reasons,observations:conflict.observations});
   continue;
  }
  const raw=accepted.get(id)?.raw;
  if(!raw)continue;
  if(Date.parse(c.kickoffUtc)===Date.parse(raw.kickoffUtc))continue;
  const identity=resolveFlashscoreCompetitionIdentity(raw);
  if(identity.canonicalSlug!==c.leagueSlug||athensDayFromKickoff(raw.kickoffUtc)!==day||
    athensDayFromKickoff(c.kickoffUtc)!==day)continue;
  const pair=c.providerTeamIds?.flashscore;
  if(!pair||pair.home!==raw.homeProviderTeamId||pair.away!==raw.awayProviderTeamId)continue;
  const f={providerFixtureId:id,providerCompetitionId:String(raw.leagueId||raw.tournamentId||raw.competitionId||""),
   dayKey:day,kickoffUtc:raw.kickoffUtc,home:{providerTeamId:raw.homeProviderTeamId},away:{providerTeamId:raw.awayProviderTeamId}};
  const evidence={schema:"ai-matchlab.exact-provider-kickoff.v1",provider:c.source,canonicalId:c.canonicalId,
   leagueSlug:c.leagueSlug,dayKey:day,providerFixtureId:id,observedAt:new Date().toISOString(),
   independentKickoffUtc:raw.kickoffUtc,independentNativeIds:pair};
  try{
   let kickoff;
   if(c.source==="espn"&&/^\d+$/.test(c.providerIds?.espn||"")){
    const url="https://site.api.espn.com/apis/site/v2/sports/soccer/"+encodeURIComponent(c.providerLeagueSlug||c.leagueSlug)+"/summary?event="+c.providerIds.espn;
    const {body,attempts}=await fetchExactProviderEvidence(url,{format:"json",errorPrefix:"exact_espn_summary_http_"});
    evidence.header=body.header;evidence.sourceUrl=url;evidence.transportAttempts=attempts;
    const proof=validateEspnExactKickoffEvidence(c,evidence,day);
    if(!proof.ok)throw Error(proof.reason);kickoff=proof.kickoffUtc;
   }else if(c.source==="flashscore"){
    const {body,attempts}=await fetchExactProviderEvidence("https://www.flashscore.com/match/"+encodeURIComponent(id)+"/",
      {format:"text",errorPrefix:"exact_match_page_http_",headers:{"user-agent":"Mozilla/5.0","accept-language":"en-US,en;q=0.9"}});
    evidence.transportAttempts=attempts;
    const proof=parseFlashscoreExactKickoffPage(body,f);
    if(!proof.ok){const error=Error(proof.reason);error.identityConflicts=proof.identityConflicts;error.observed=proof.observed;error.expected=f;error.transportAttempts=attempts;throw error;}evidence.primaryProof=proof;evidence.sourceUrl=proof.sourceUrl;kickoff=proof.kickoffUtc;
   }else continue;
   const before=c.kickoffUtc;
   c.exactProviderKickoffEvidence=evidence;
   if(Date.parse(before)!==Date.parse(kickoff)){
    c.kickoffUtc=kickoff;
    if(typeof c.matchKey==="string"&&c.matchKey.includes("|"))c.matchKey=buildMatchKey(c);
    changed.push({canonicalId:c.canonicalId,before,after:kickoff});
   }
   verified.push({canonicalId:c.canonicalId,primary:kickoff,independent:raw.kickoffUtc});
   dirty=true;
  }catch(error){
   const failure={canonicalId:c.canonicalId,error:String(error.message),identityConflicts:error.identityConflicts,observed:error.observed,expected:error.expected,transportAttempts:error.transportAttempts||evidence.transportAttempts};
   if(failure.error==="exact_match_page_identity_conflict" &&
      Array.isArray(error.identityConflicts) && error.identityConflicts.length===2 &&
      error.identityConflicts.includes("home_native_id") && error.identityConflicts.includes("away_native_id")){
    try{
     if(!independentByLeague.has(c.leagueSlug))
      independentByLeague.set(c.leagueSlug,await fetchIdentityConfirmationFixturesSource2(c.leagueSlug,day));
     failure.independentConfirmation=classifyOrderedIdentityConfirmation({
      canonicalId:c.canonicalId,leagueSlug:c.leagueSlug,dayKey:day,kickoffUtc:raw.kickoffUtc,
      homeTeam:c.homeTeam,awayTeam:c.awayTeam
     },independentByLeague.get(c.leagueSlug));
     failure.recoveryDisposition=classifyExactReversedUrlRecovery(f,{
      reason:failure.error,identityConflicts:failure.identityConflicts,observed:failure.observed
     },failure.independentConfirmation);
    }catch{failure.independentConfirmation={status:"INDEPENDENT_CONFIRMATION_FAILED"};}
   }
   errors.push(failure);
  }
 }
 if(dirty&&write)pendingWrites.push({pathname,before,content:JSON.stringify(payload,null,2)+"\n"});
}
// Never persist a partially reconciled candidate when any evidence check failed.
if(!errors.length&&write&&pendingWrites.length)createRecoveryBindingJournal().withWriteAdmission(day,()=>{
 // Network acquisition occurs outside the lock. Refuse the entire write
 // set if any candidate's exact input bytes changed in the meantime.
 for(const item of pendingWrites)if(!fs.readFileSync(item.pathname).equals(item.before))throw Error("kickoff_reconciliation_input_drift:"+item.pathname);
 for(const item of pendingWrites)fs.writeFileSync(item.pathname,item.content);
});
const writesApplied=errors.length||!write?0:pendingWrites.length;
const conflictReport=emitConflictReport(errors,pendingWrites.length,writesApplied);
console.log(JSON.stringify({dayKey:day,write,changed,verified,errors,writesApplied,conflictReport},null,2));
if(errors.length)process.exitCode=1;
