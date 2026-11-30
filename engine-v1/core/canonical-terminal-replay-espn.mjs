// Bounded independent ESPN truth qualification, never publication authority.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { normalizeFixture } from './normalize.js';
import { athensDayFromKickoff, shiftDay } from './daykey.js';
import { classifyOperationalMatchState, OPERATIONAL_MATCH_STATE,
  hasProtectedNonPlayedSignal, isPlayedFinal, isPreKickoffNonPlayed, matchStateTokens } from './non-played-state.js';
import { verifiedExactWrongDayFetches } from './exact-wrongday-removal-evidence.js';
import { certifiedProviderKickoffUtc } from './exact-provider-kickoff-evidence.js';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
const digits = x => typeof x === 'string' && /^[1-9][0-9]*$/.test(x);
const score = x => (typeof x === 'string' && /^[0-9]+$/.test(x)) ||
  (typeof x === 'number' && Number.isSafeInteger(x) && x >= 0);
const instant = x => typeof x === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/i.test(x) &&
  Number.isFinite(Date.parse(x));
const mutable = new Set(['status','statusType','rawStatus','minute','scoreHome',
  'scoreAway','penalties','decidedBy','lastSeenAt']);
const statusFields = [...mutable].filter(k => k !== 'lastSeenAt');
const frozen = r => Object.fromEntries(Object.entries(r).filter(([k]) => !mutable.has(k)));
const semanticStatus = r => Object.fromEntries(statusFields.map(k => [k,r[k] ?? null]));
function requireTruth(ok,reason) { if (!ok) throw Error(reason); }

// A verified move to another Athens day is membership reconciliation, not
// permission to promote a postponed status. Only a genuinely unplayed,
// explicitly postponed occurrence can use this additional path.
function isExactUnplayedPostponement(row) {
  const tokens=matchStateTokens(row);
  return isPreKickoffNonPlayed(row) &&
    tokens.some(t=>t==='STATUS_POSTPONED'||t==='POSTPONED') &&
    tokens.every(t=>['SPECIAL','STATUS_POSTPONED','POSTPONED','NON_PLAYED_TERMINAL'].includes(t)) &&
    row.minute==null;
}
function hasNoPlayedTruth(row) {
  return !row.authoritativeTerminalWriteback && !isPlayedFinal(row) &&
    row.scoreHome==null && row.scoreAway==null && row.homeScore==null && row.awayScore==null &&
    row.finalScore==null && row.penalties==null && row.decidedBy==null &&
    row.isDisplayFinal!==true && row.finalized!==true && row.finalized!==1;
}

// A certificate refresh can update only its observation clock and ESPN's
// recency flag. Independently validate the whole retained header modulo that
// one volatile flag; do not treat the original response as authenticated.
function comparableKickoffHeader(header){
 const h=structuredClone(header);
 for(const comp of h.competitions??[]){
  requireTruth(typeof comp.recent==='boolean'||comp.recent===undefined,'invalid_recency_flag');
  delete comp.recent;
 }
 return h;
}
function exactKickoffCertificateRefresh(before,after,header,observedAt){
 const old=before.exactProviderKickoffEvidence,next=after.exactProviderKickoffEvidence;
 if(!old||!next||equal(old,next))return false;
 const omitCertificate=r=>Object.fromEntries(Object.entries(r).filter(([k])=>k!=='exactProviderKickoffEvidence'));
 if(!equal(omitCertificate(before),omitCertificate(after)))return false;
 const project=e=>({...e,observedAt:null,header:comparableKickoffHeader(e.header)});
 requireTruth(equal(project(old),project(next)),'kickoff_certificate_nonvolatile_drift');
 requireTruth(instant(old.observedAt)&&instant(next.observedAt)&&Date.parse(old.observedAt)<Date.parse(next.observedAt)&&Date.parse(next.observedAt)<=Date.parse(observedAt),'kickoff_certificate_clock');
 const native=after.providerIds?.espn,fs=after.providerIds?.flashscore,teams=after.providerTeamIds?.flashscore;
 const endpoint='https://site.api.espn.com/apis/site/v2/sports/soccer/'+(after.providerLeagueSlug||after.leagueSlug)+'/summary?event='+native;
 for(const [row,e] of [[before,old],[after,next]]){
  requireTruth(typeof fs==='string'&&fs&&e.providerFixtureId===fs&&e.sourceUrl===endpoint&&
    typeof teams?.home==='string'&&teams.home&&typeof teams?.away==='string'&&teams.away&&teams.home!==teams.away&&
    equal(e.independentNativeIds,{home:teams.home,away:teams.away})&&instant(e.independentKickoffUtc)&&athensDayFromKickoff(e.independentKickoffUtc)===row.dayKey&&
    Date.parse(certifiedProviderKickoffUtc(row))===Date.parse(row.kickoffUtc),'kickoff_certificate_identity');
 }
 requireTruth(equal(comparableKickoffHeader(next.header),comparableKickoffHeader(header)),'kickoff_certificate_independent_header_mismatch');
 return true;
}

// A newly attached certificate is independent of the sporting transition.
// Both must pass; a certificate alone cannot authorize a terminal update.
function exactKickoffCertificateAddition(before,after,header,observedAt){
 if(own(before,'exactProviderKickoffEvidence')||!own(after,'exactProviderKickoffEvidence'))return false;
 const e=after.exactProviderKickoffEvidence;
 const fs=before.providerIds?.flashscore,teams=before.providerTeamIds?.flashscore;
 const endpoint='https://site.api.espn.com/apis/site/v2/sports/soccer/'+(before.providerLeagueSlug||before.leagueSlug)+'/summary?event='+before.providerIds?.espn;
 requireTruth(e&&equal(Object.keys(e).sort(),['schema','provider','canonicalId','leagueSlug','dayKey','providerFixtureId','observedAt','independentKickoffUtc','independentNativeIds','header','sourceUrl'].sort()),'kickoff_addition_shape');
 requireTruth(typeof fs==='string'&&fs&&e.providerFixtureId===fs&&e.sourceUrl===endpoint&&
  typeof teams?.home==='string'&&teams.home&&typeof teams?.away==='string'&&teams.away&&teams.home!==teams.away&&
  equal(e.independentNativeIds,{home:teams.home,away:teams.away})&&instant(e.independentKickoffUtc)&&athensDayFromKickoff(e.independentKickoffUtc)===before.dayKey&&
  Date.parse(certifiedProviderKickoffUtc(after))===Date.parse(before.kickoffUtc),'kickoff_addition_identity');
 requireTruth([before.lastSeenAt,after.lastSeenAt,e.observedAt,observedAt].every(instant)&&
  Date.parse(before.lastSeenAt)<=Date.parse(e.observedAt)&&Date.parse(e.observedAt)<=Date.parse(after.lastSeenAt)&&Date.parse(after.lastSeenAt)<=Date.parse(observedAt),'kickoff_addition_clock');
 requireTruth(equal(comparableKickoffHeader(e.header),comparableKickoffHeader(header)),'kickoff_addition_independent_header_mismatch');
 return true;
}

export function qualifyEspnReplayObservation({before,after,dayKey,leagueSlug,currentMeta,
  sourceKind,sourceDate,rawBytes,responseSha256,observedAt,kickoffSummaryProof}) {
  const base = {canonicalId:before?.canonicalId ?? null, boundedTruthQualified:false,
    historicalObservationVerified:false, canonicalWriteAuthorized:false, publicationAuthorized:false};
  try {
    requireTruth(before && before.source === 'espn' && before.dayKey === dayKey &&
      before.leagueSlug === leagueSlug && typeof before.canonicalId === 'string' &&
      before.canonicalId.length > 0, 'archived_binding_missing');
    const native = before.providerIds?.espn;
    const providerSlug = before.providerLeagueSlug || before.leagueSlug;
    const teamIds = before.providerTeamIds?.espn;
    requireTruth(digits(native) && before.sourceId === native && before.sourceMatchId === native &&
      /^[a-z0-9._-]+$/.test(providerSlug) && digits(teamIds?.home) && digits(teamIds?.away) &&
      teamIds.home !== teamIds.away && before.providerTeamIdentityConflict !== true,
      'archived_native_binding_invalid');
    requireTruth(instant(before.kickoffUtc) && athensDayFromKickoff(before.kickoffUtc) === dayKey,
      'archived_day_mismatch');
    requireTruth(Buffer.isBuffer(rawBytes) && /^[a-f0-9]{64}$/.test(responseSha256 || '') &&
      sha256(rawBytes) === responseSha256, 'response_digest_mismatch');
    requireTruth(instant(observedAt), 'observation_time_invalid');
    const doc = JSON.parse(rawBytes.toString('utf8'));
    let event;
    if (sourceKind === 'summary') {
      requireTruth(doc.header?.league?.slug === providerSlug &&
        String(doc.header?.id) === native &&
        Array.isArray(doc.header?.competitions) && doc.header.competitions.length === 1,
        'summary_identity_mismatch');
      const comp = doc.header.competitions[0];
      event = {id:doc.header.id,date:comp.date,competitions:[comp]};
    } else if (sourceKind === 'scoreboard') {
      requireTruth([dayKey,shiftDay(dayKey,-1),shiftDay(dayKey,1)].includes(sourceDate) &&
        Array.isArray(doc.leagues) && doc.leagues.filter(l=>l.slug===providerSlug).length===1 &&
        Array.isArray(doc.events), 'scoreboard_league_or_date_mismatch');
      const matches = doc.events.filter(e => String(e.id) === native);
      requireTruth(matches.length === 1, 'scoreboard_exact_event_not_unique');
      event = matches[0];
    } else throw Error('source_kind_denied');
    requireTruth(String(event.id)===native && Array.isArray(event.competitions) &&
      event.competitions.length===1 && String(event.competitions[0].id)===native,
      'competition_identity_mismatch');
    const comp=event.competitions[0];
    requireTruth(instant(event.date) && instant(comp.date) &&
      Date.parse(event.date)===Date.parse(comp.date),'source_kickoff_invalid');
    const sides=comp.competitors;
    requireTruth(Array.isArray(sides) && sides.length===2 &&
      sides.filter(s=>s.homeAway==='home').length===1 &&
      sides.filter(s=>s.homeAway==='away').length===1,'source_orientation_invalid');
    for (const side of sides) requireTruth(String(side.team?.id)===teamIds[side.homeAway],
      'source_team_identity_mismatch');
    const sourceDay=athensDayFromKickoff(event.date);
    const normalized=normalizeFixture(event,providerSlug);
    requireTruth(normalized?.sourceId===native && normalized.dayKey===sourceDay &&
      equal(normalized.providerTeamIds?.espn,teamIds),'source_normalization_mismatch');
    const evidence={sourceKind,sourceDay,sourceKickoffUtc:normalized.kickoffUtc,
      normalizedStatus:semanticStatus(normalized),responseSha256,observedAt};
    if (after === null) {
      const scheduled=classifyOperationalMatchState(before)===OPERATIONAL_MATCH_STATE.SCHEDULED &&
        !hasProtectedNonPlayedSignal(before);
      const postponed=isExactUnplayedPostponement(before);
      requireTruth(sourceKind==='summary' && sourceDay!==dayKey &&
        (scheduled||postponed) && hasNoPlayedTruth(before),'wrong_day_removal_denied');
      const records=verifiedExactWrongDayFetches(dayKey,leagueSlug,currentMeta);
      const matching=Array.isArray(records)?records.filter(r=>r.providerSlug===providerSlug &&
        r.providerMatchId===native && equal(r.removedCanonicalFixtureIds,[before.canonicalId])):[];
      requireTruth(currentMeta?.exactEventSummaryReconciliation?.removalEvidenceSchema===
        'ai-matchlab.exact-wrongday-removal.v2' && matching.length===1 &&
        /^\d{4}-\d{2}-\d{2}$/.test(matching[0].authoritativeDayKey) &&
        Number.isFinite(Date.parse(matching[0].authoritativeDayKey+'T00:00:00Z')) &&
        new Date(matching[0].authoritativeDayKey+'T00:00:00Z').toISOString().slice(0,10)===matching[0].authoritativeDayKey &&
        matching[0].authoritativeDayKey!==dayKey,'wrong_day_producer_proof_missing');
      // Both observations exclude the archived day; a changed destination day
      // does not independently authenticate the historical removal decision.
      const historicalDestinationMatches=matching[0].authoritativeDayKey===sourceDay;
      const membership={archivedDayExcluded:true,recordedDestinationDay:matching[0].authoritativeDayKey,
        observedDestinationDay:sourceDay,historicalDestinationMatches};
      if(!historicalDestinationMatches)return {...base,...evidence,...membership,
        decision:'HOLD',reason:'historical_destination_changed'};
      return {...base,...evidence,...membership,boundedTruthQualified:true,decision:'EXACT_WRONG_DAY_REMOVAL'};
    }
    if(after&&sourceKind==='summary'&&sourceDay===dayKey&&Date.parse(normalized.kickoffUtc)===Date.parse(before.kickoffUtc)&&
      exactKickoffCertificateRefresh(before,after,doc.header,observedAt)){
      return {...base,...evidence,boundedTruthQualified:true,decision:'EXACT_KICKOFF_CERTIFICATE_REFRESH'};
    }
    let certificateAddition=false;
    if(after&&own(after,'exactProviderKickoffEvidence')&&!own(before,'exactProviderKickoffEvidence')){
      // Summary is required for certificate validation. A scoreboard may
      // independently complete the sporting bundle when summary lacks clock.
      let proofHeader=doc.header,proofTime=observedAt;
      if(sourceKind==='scoreboard'){
        const p=kickoffSummaryProof;
        requireTruth(p&&Buffer.isBuffer(p.rawBytes)&&sha256(p.rawBytes)===p.responseSha256&&instant(p.observedAt),'kickoff_summary_proof_missing');
        proofHeader=JSON.parse(p.rawBytes.toString('utf8')).header;proofTime=p.observedAt;
      }
      certificateAddition=exactKickoffCertificateAddition(before,after,proofHeader,proofTime);
    }
    const withoutCertificate=r=>Object.fromEntries(Object.entries(r).filter(([k])=>k!=='exactProviderKickoffEvidence'));
    requireTruth(after && (certificateAddition?equal(frozen(before),frozen(withoutCertificate(after))):equal(frozen(before),frozen(after))), 'frozen_or_identity_drift');
    requireTruth(instant(before.lastSeenAt) && instant(after.lastSeenAt) &&
      Date.parse(before.lastSeenAt)<=Date.parse(after.lastSeenAt) &&
      Date.parse(after.lastSeenAt)<=Date.parse(observedAt),'observation_chronology_invalid');
    requireTruth(sourceDay===dayKey && Date.parse(normalized.kickoffUtc)===Date.parse(before.kickoffUtc),
      'source_day_or_kickoff_mismatch');
    // Only the two producer-optional null fields and the observation clock may
    // differ here. Preserve every other key, including absent-vs-null status
    // fields, and never authenticate the historical observation timestamp.
    const semanticRow = row => Object.fromEntries(Object.entries(row).filter(([k,v]) =>
      k!=='lastSeenAt' && !(['penalties','decidedBy'].includes(k)&&v===null)));
    if(!certificateAddition&&equal(semanticRow(before),semanticRow(after))) {
      return {...base,...evidence,boundedTruthQualified:true,
        decision:'NO_SPORTING_TRUTH_CHANGE',historicalObservationVerified:false};
    }
    const previousState=classifyOperationalMatchState(before);
    requireTruth(!hasProtectedNonPlayedSignal(before) && !before.authoritativeTerminalWriteback &&
      [OPERATIONAL_MATCH_STATE.SCHEDULED,OPERATIONAL_MATCH_STATE.LIVE].includes(previousState),
      'protected_or_terminal_previous_state');
    requireTruth(after.status==='FT' && isPlayedFinal(after) && isPlayedFinal(normalized) &&
      comp.status?.type?.completed===true && comp.status?.type?.state==='post' &&
      sides.every(s=>score(s.score)) &&
      [after.scoreHome,after.scoreAway,normalized.scoreHome,normalized.scoreAway]
        .every(x=>Number.isSafeInteger(x)&&x>=0),'not_exact_played_terminal_truth');
    requireTruth(typeof normalized.minute==='string' && normalized.minute.length>0,
      'source_terminal_clock_missing');
    const actual=semanticStatus(after), expected=semanticStatus(normalized);
    const mismatches=statusFields.filter(k=>!equal(actual[k],expected[k]));
    requireTruth(mismatches.length===0,'terminal_bundle_mismatch:'+mismatches.join(','));
    if (expected.penalties!==null) requireTruth(
      [expected.penalties.home,expected.penalties.away].every(x=>Number.isSafeInteger(x)&&x>=0) &&
      sides.every(s=>score(s.shootoutScore)), 'invalid_source_penalty_score');
    return {...base,...evidence,boundedTruthQualified:true,decision:'EXACT_TERMINAL_BUNDLE',kickoffCertificateAdditionVerified:certificateAddition};
  } catch(error) {
    return {...base,decision:'HOLD',reason:error.message};
  }
}
