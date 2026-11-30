import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {parseFlashscoreFeed} from '../odds/flashscore-fixtures-source.js';
import {athensDayFromKickoff} from './daykey.js';
import {classifyOperationalMatchState,OPERATIONAL_MATCH_STATE,hasProtectedNonPlayedSignal} from './non-played-state.js';
import {mergeStatusRow,isExactFlashscorePostponedRow,buildFlashscorePostponedIncoming} from '../jobs/run-live-status-refresh-day.js';
const digest=b=>createHash('sha256').update(b).digest('hex');
const instant=x=>typeof x==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/i.test(x)&&Number.isFinite(Date.parse(x));
const check=(x,r)=>{if(!x)throw Error(r)};
const fields=['penalties','decidedBy'];
function comparable(row){const out=structuredClone(row);delete out.lastSeenAt;
  for(const k of fields)if(out[k]==null)delete out[k];
  if(out.statusCorrection)delete out.statusCorrection.correctedAt;
  return out;
}
export function qualifyFlashscoreReplay({before,after,dayKey,rawBytes,responseSha256,observedAt}){
 const base={boundedTruthQualified:false,historicalObservationVerified:false,publicationAuthorized:false,canonicalWriteAuthorized:false};
 try{
  check(before&&after&&before.dayKey===dayKey&&after.dayKey===dayKey&&before.source==='flashscore','archived_binding_missing');
  const id=before.providerIds?.flashscore,teams=before.providerTeamIds?.flashscore;
  check(typeof id==='string'&&id.length>0&&before.sourceId===id&&before.sourceMatchId===id&&
    typeof teams?.home==='string'&&teams.home&&typeof teams?.away==='string'&&teams.away&&teams.home!==teams.away&&
    before.providerTeamIdentityConflict!==true,'native_binding_invalid');
  check(Buffer.isBuffer(rawBytes)&&digest(rawBytes)===responseSha256,'response_digest_mismatch');
  check([before.lastSeenAt,after.lastSeenAt,observedAt,before.kickoffUtc].every(instant)&&
    Date.parse(before.lastSeenAt)<=Date.parse(after.lastSeenAt)&&Date.parse(after.lastSeenAt)<=Date.parse(observedAt),'observation_chronology_invalid');
  const rows=parseFlashscoreFeed(rawBytes.toString('utf8')).filter(x=>x.matchId===id);
  check(rows.length===1,'source_event_not_unique');const row=rows[0];
  check(row.homeProviderTeamId===teams.home&&row.awayProviderTeamId===teams.away&&
    instant(row.kickoffUtc)&&Date.parse(row.kickoffUtc)===Date.parse(before.kickoffUtc)&&
    athensDayFromKickoff(row.kickoffUtc)===dayKey,'source_identity_or_kickoff_mismatch');
  check(classifyOperationalMatchState(before)===OPERATIONAL_MATCH_STATE.SCHEDULED&&!hasProtectedNonPlayedSignal(before)&&
    !before.authoritativeTerminalWriteback&&before.scoreHome==null&&before.scoreAway==null&&before.penalties==null&&before.decidedBy==null,'protected_previous_truth');
  let expected,decision;
  if(after.status==='FT'){
    check(row.statusCode==='3'&&row.statusDetailCode==='3'&&row.playedFinal&&
      [row.scoreHome,row.scoreAway].every(x=>Number.isSafeInteger(x)&&x>=0),'source_played_final_missing');
    expected=mergeStatusRow(before,{source:'flashscore',sourceId:id,sourceMatchId:id,
      leagueSlug:before.leagueSlug,leagueName:before.leagueName,dayKey,fetchedDayKey:before.fetchedDayKey||dayKey,
      kickoffUtc:before.kickoffUtc,homeTeam:before.homeTeam,awayTeam:before.awayTeam,
      status:'FT',statusType:'STATUS_FINAL',rawStatus:'STATUS_FINAL',minute:'FT',
      scoreHome:row.scoreHome,scoreAway:row.scoreAway,lastSeenAt:after.lastSeenAt});
    decision='EXACT_FLASHSCORE_FINAL';
  }else if(after.status==='STATUS_POSTPONED'){
    check(row.statusCode==='3'&&row.statusDetailCode==='4'&&row.nonPlayedTerminal&&
      !row.playedFinal&&row.scoreHome===null&&row.scoreAway===null&&
      isExactFlashscorePostponedRow(row,dayKey,before),'source_postponement_not_approved');
    check(after.statusCorrection?.correctedAt===after.lastSeenAt,'correction_clock_mismatch');
    expected=buildFlashscorePostponedIncoming(before,row,dayKey);
    decision='EXACT_FLASHSCORE_POSTPONEMENT';
  }else throw Error('unsupported_transition');
  check(equal(comparable(expected),comparable(after)),'producer_output_mismatch');
  return {...base,boundedTruthQualified:true,decision,responseSha256,observedAt};
 }catch(e){return {...base,decision:'HOLD',reason:e.message};}
}
