import test from 'node:test';
import assert from 'node:assert/strict';
import {qualifyEspnReplayObservation as qualify,sha256} from './canonical-terminal-replay-espn.mjs';

function fixture() {
  const before={canonicalId:'cid_test_home_away_20261010',source:'espn',sourceId:'123',
    sourceMatchId:'123',providerIds:{espn:'123'},providerTeamIds:{espn:{home:'11',away:'22'}},
    leagueSlug:'test.1',providerLeagueSlug:'test.1',dayKey:'2026-10-10',
    kickoffUtc:'2026-10-10T12:00:00Z',homeTeam:'Home',awayTeam:'Away',
    status:'PRE',rawStatus:'STATUS_SCHEDULED',scoreHome:null,scoreAway:null,
    minute:"0'",lastSeenAt:'2026-10-10T08:00:00Z',prediction:{p:.7}};
  const after={...structuredClone(before),status:'FT',rawStatus:'STATUS_FULL_TIME',
    scoreHome:2,scoreAway:1,minute:"90'+4'",lastSeenAt:'2026-10-10T14:00:00Z',
    penalties:null,decidedBy:null};
  const comp={id:'123',date:before.kickoffUtc,status:{type:{name:'STATUS_FULL_TIME',
    state:'post',completed:true},displayClock:after.minute},competitors:[
      {homeAway:'home',team:{id:'11',displayName:'Home'},score:'2'},
      {homeAway:'away',team:{id:'22',displayName:'Away'},score:'1'}]};
  const doc={leagues:[{slug:'test.1'}],events:[{id:'123',date:comp.date,competitions:[comp]}]};
  return {before,after,doc,comp,dayKey:before.dayKey,leagueSlug:before.leagueSlug,
    sourceKind:'scoreboard',sourceDate:before.dayKey,observedAt:'2026-10-11T00:00:00Z'};
}
function run(f,hash) {
  const rawBytes=Buffer.from(JSON.stringify(f.doc));
  return qualify({...f,rawBytes,responseSha256:hash??sha256(rawBytes)});
}
test('exact independent terminal bundle passes without publication authority',()=>{
  const r=run(fixture());
  assert.equal(r.decision,'EXACT_TERMINAL_BUNDLE',r.reason);
  assert.equal(r.boundedTruthQualified,true);
  assert.equal(r.historicalObservationVerified,false);
  assert.equal(r.canonicalWriteAuthorized,false);
  assert.equal(r.publicationAuthorized,false);
});
for (const [label,mutate] of Object.entries({
  identity:f=>{f.after.canonicalId='changed'},
  prediction:f=>{f.after.prediction.p=.9},
  provider:f=>{f.after.providerIds.espn='456'},
  sourceEvent:f=>{f.doc.events[0].id='456'},
  sourceLeague:f=>{f.doc.leagues[0].slug='other.1'},
  sourceDuplicate:f=>{f.doc.events.push(structuredClone(f.doc.events[0]))},
  orientation:f=>{f.comp.competitors.reverse();f.comp.competitors[0].homeAway='home';f.comp.competitors[1].homeAway='away'},
  terminalRewrite:f=>{Object.assign(f.before,{status:'FT',rawStatus:'STATUS_FULL_TIME',scoreHome:3,scoreAway:1})},
  protected:f=>{Object.assign(f.before,{status:'SPECIAL',rawStatus:'STATUS_POSTPONED'})},
  score:f=>{f.after.scoreHome=3},
  clock:f=>{delete f.comp.status.displayClock},
  clockMismatch:f=>{f.comp.status.displayClock="90'+7'"},
  regression:f=>{f.after.lastSeenAt='2026-10-09T00:00:00Z'},
  live:f=>{f.after.status='LIVE'},
  invalidSourceScore:f=>{f.comp.competitors[0].score=true},
  kickoff:f=>{f.doc.events[0].date=f.comp.date='2026-10-10T13:00:00Z'}
})) test('rejects '+label,()=>{const f=fixture();mutate(f);const r=run(f);assert.equal(r.boundedTruthQualified,false,r.decision);});
test('rejects forged digest',()=>assert.equal(run(fixture(),'0'.repeat(64)).reason,'response_digest_mismatch'));

function wrongDay() {
  const f=fixture();
  f.after=null;f.sourceKind='summary';f.comp.date='2026-10-13T12:00:00Z';
  f.comp.status={type:{name:'STATUS_SCHEDULED',state:'pre',completed:false},displayClock:"0'"};
  for(const side of f.comp.competitors)delete side.score;
  f.doc={header:{id:'123',league:{slug:'test.1'},competitions:[f.comp]}};
  f.currentMeta={acquisitionProvider:'espn_direct_league_status',
    requestedLeagueSlug:'test.1',requestedDayKey:f.dayKey,providerFetchSlugs:['test.1'],
    exactEventSummaryReconciliation:{removalEvidenceSchema:'ai-matchlab.exact-wrongday-removal.v2',
      candidates:1,wrongDayMatches:1,wrongDayRemovedRows:1,wrongDayIdentityRejectedRows:0,
      policy:{exactProviderIdOnly:true,authoritativeEventDayOnly:true,teamIdentityRequired:true,
        homeAwayOrientationRequired:true,crossDayStatusPromotion:false,heuristicFinalPromotion:false},
      fetches:[{ok:true,kind:'other_day',providerSlug:'test.1',providerMatchId:'123',
        authoritativeDayKey:'2026-10-13',canonicalRemovalVerified:true,teamIdentityVerified:true,
        homeAwayOrientationVerified:true,canonicalIdentityRejected:false,
        removedCanonicalFixtureIds:[f.before.canonicalId]}]}};
  return f;
}
test('wrong-day requires independent event and exact persisted removal binding',()=>{
  const r=run(wrongDay());assert.equal(r.decision,'EXACT_WRONG_DAY_REMOVAL',r.reason);
});
for(const [label,mutate] of Object.entries({
  missingProof:f=>{delete f.currentMeta},
  forgedDay:f=>{f.currentMeta.exactEventSummaryReconciliation.fetches[0].authoritativeDayKey='2026-10-14'},
  sameDay:f=>{f.comp.date=f.before.kickoffUtc},
  removedWrongIdentity:f=>{f.currentMeta.exactEventSummaryReconciliation.fetches[0].removedCanonicalFixtureIds=['other']},
  terminalRemoval:f=>{f.before.status='FT';f.before.rawStatus='STATUS_FINAL'},
  swappedTeams:f=>{f.comp.competitors[0].team.id='22'}
}))test('rejects wrong-day '+label,()=>{const f=wrongDay();mutate(f);assert.equal(run(f).boundedTruthQualified,false);});

test('exact unplayed postponement can be removed from its old day without status promotion',()=>{
  const f=wrongDay();Object.assign(f.before,{status:'SPECIAL',rawStatus:'STATUS_POSTPONED',minute:null});
  const r=run(f);assert.equal(r.decision,'EXACT_WRONG_DAY_REMOVAL',r.reason);
  assert.equal(r.publicationAuthorized,false);assert.equal(r.canonicalWriteAuthorized,false);
});
for(const [label,mutate] of Object.entries({
  cancelled:f=>{f.before.rawStatus='STATUS_CANCELLED'},
  abandoned:f=>{f.before.rawStatus='STATUS_ABANDONED'},
  contradictory:f=>{f.before.statusType='STATUS_CANCELLED'},
  scored:f=>{f.before.scoreHome=0},
  aliasScore:f=>{f.before.homeScore=0},
  terminalWriteback:f=>{f.before.authoritativeTerminalWriteback={observation:{scoreHome:0}}},
  playedMinute:f=>{f.before.minute="45'"},
  missingProof:f=>{delete f.currentMeta},
  sameDay:f=>{f.comp.date=f.before.kickoffUtc},
  swappedTeams:f=>{f.comp.competitors[1].team.id='11'}
}))test('rejects postponed wrong-day '+label,()=>{
  const f=wrongDay();Object.assign(f.before,{status:'SPECIAL',rawStatus:'STATUS_POSTPONED',minute:null});
  mutate(f);assert.equal(run(f).boundedTruthQualified,false);
});

test('later rescheduling corroborates exclusion, not historical destination or full admission',()=>{
  const f=wrongDay();f.comp.date='2026-10-15T12:00:00Z';
  const r=run(f);
  assert.equal(r.decision,'HOLD');
  assert.equal(r.reason,'historical_destination_changed');
  assert.equal(r.archivedDayExcluded,true);
  assert.equal(r.recordedDestinationDay,'2026-10-13');
  assert.equal(r.observedDestinationDay,'2026-10-15');
  assert.equal(r.historicalDestinationMatches,false);
  assert.equal(r.boundedTruthQualified,false);
  assert.equal(r.publicationAuthorized,false);
});
test('forged removal of a different canonical ID cannot establish exclusion',()=>{
  const f=wrongDay();f.comp.date='2026-10-15T12:00:00Z';
  f.currentMeta.exactEventSummaryReconciliation.fetches[0].removedCanonicalFixtureIds=['other'];
  assert.equal(run(f).archivedDayExcluded,undefined);
});

test('null optional field removal preserves all sporting truth',()=>{
  const f=fixture();f.before.penalties=null;f.before.decidedBy=null;
  f.after=structuredClone(f.before);delete f.after.penalties;delete f.after.decidedBy;
  assert.equal(run(f).decision,'NO_SPORTING_TRUTH_CHANGE');
});
test('terminal observation clock update does not rewrite terminal truth',()=>{
  const f=fixture();f.before=structuredClone(f.after);
  f.after.lastSeenAt='2026-10-10T15:00:00Z';
  const r=run(f);assert.equal(r.decision,'NO_SPORTING_TRUTH_CHANGE',r.reason);
  assert.equal(r.historicalObservationVerified,false);assert.equal(r.publicationAuthorized,false);
});
for(const [label,mutate] of Object.entries({
  nonNullPenalty:f=>{f.before.penalties={home:4,away:3};delete f.after.penalties},
  otherNull:f=>{f.before.statusType=null;delete f.after.statusType},
  regressedClock:f=>{f.after.lastSeenAt='2026-10-09T01:00:00Z'},
  futureClock:f=>{f.after.lastSeenAt='2026-10-12T01:00:00Z'},
  wrongSource:f=>{f.comp.competitors[0].team.id='99'},
  prediction:f=>{f.after.prediction.p=.9}
}))test('rejects no-truth-change '+label,()=>{
  const f=fixture();f.before=structuredClone(f.after);f.after=structuredClone(f.before);
  f.after.lastSeenAt='2026-10-10T15:00:00Z';mutate(f);
  assert.equal(run(f).boundedTruthQualified,false);
});

function kickoffRefresh(){
 const f=fixture();f.sourceKind='summary';f.before=structuredClone(f.after);
 f.before.providerIds.flashscore='fs-event';f.before.providerTeamIds.flashscore={home:'fs-h',away:'fs-a'};
 const header={id:'123',league:{slug:'test.1'},competitions:[{...structuredClone(f.comp),recent:true}]};
 const e={schema:'ai-matchlab.exact-provider-kickoff.v1',provider:'espn',canonicalId:f.before.canonicalId,leagueSlug:f.leagueSlug,dayKey:f.dayKey,providerFixtureId:'fs-event',observedAt:'2026-10-10T14:10:00Z',independentKickoffUtc:'2026-10-10T11:45:00Z',independentNativeIds:{home:'fs-h',away:'fs-a'},header,sourceUrl:'https://site.api.espn.com/apis/site/v2/sports/soccer/test.1/summary?event=123'};
 f.before.exactProviderKickoffEvidence=e;f.after=structuredClone(f.before);
 f.after.exactProviderKickoffEvidence.observedAt='2026-10-10T15:00:00Z';
 f.after.exactProviderKickoffEvidence.header.competitions[0].recent=false;
 f.doc={header:structuredClone(f.after.exactProviderKickoffEvidence.header)};
 return f;
}
test('exact kickoff certificate refresh accepts only clock and recency drift',()=>{const r=run(kickoffRefresh());assert.equal(r.decision,'EXACT_KICKOFF_CERTIFICATE_REFRESH',r.reason);assert.equal(r.historicalObservationVerified,false);assert.equal(r.publicationAuthorized,false)});
for(const [name,mutate] of Object.entries({prediction:f=>f.after.prediction.p=.9,headerScore:f=>f.after.exactProviderKickoffEvidence.header.competitions[0].competitors[0].score='9',sourceHeader:f=>f.doc.header.competitions[0].competitors[0].score='9',native:f=>f.after.exactProviderKickoffEvidence.independentNativeIds.home='other',url:f=>f.after.exactProviderKickoffEvidence.sourceUrl='https://example.com/',clock:f=>f.after.exactProviderKickoffEvidence.observedAt='2026-10-12T00:00:00Z',kickoff:f=>f.doc.header.competitions[0].date='2026-10-10T13:00:00Z',missingPrior:f=>delete f.before.exactProviderKickoffEvidence}))test('kickoff certificate rejects '+name,()=>{const f=kickoffRefresh();mutate(f);assert.equal(run(f).boundedTruthQualified,false)});

function kickoffAddition(){
 const f=fixture();f.sourceKind='summary';
 f.before.providerIds.flashscore='fs-event';f.before.providerTeamIds.flashscore={home:'fs-h',away:'fs-a'};
 f.after.providerIds=structuredClone(f.before.providerIds);f.after.providerTeamIds=structuredClone(f.before.providerTeamIds);
 const header={id:'123',league:{slug:'test.1'},competitions:[structuredClone(f.comp)]};
 f.after.exactProviderKickoffEvidence={schema:'ai-matchlab.exact-provider-kickoff.v1',provider:'espn',canonicalId:f.before.canonicalId,leagueSlug:f.leagueSlug,dayKey:f.dayKey,providerFixtureId:'fs-event',observedAt:'2026-10-10T13:59:00Z',independentKickoffUtc:'2026-10-10T11:45:00Z',independentNativeIds:{home:'fs-h',away:'fs-a'},header,sourceUrl:'https://site.api.espn.com/apis/site/v2/sports/soccer/test.1/summary?event=123'};
 f.doc={header:structuredClone(header)};return f;
}
test('new exact certificate and terminal bundle both required',()=>{const r=run(kickoffAddition());assert.equal(r.decision,'EXACT_TERMINAL_BUNDLE',r.reason);assert.equal(r.kickoffCertificateAdditionVerified,true);assert.equal(r.publicationAuthorized,false)});
for(const [name,mutate] of Object.entries({score:f=>f.after.scoreHome=9,prediction:f=>f.after.prediction.p=.9,extra:f=>f.after.exactProviderKickoffEvidence.extra=true,clock:f=>f.after.exactProviderKickoffEvidence.observedAt='2026-10-10T15:00:00Z',native:f=>f.after.exactProviderKickoffEvidence.independentNativeIds.home='bad',header:f=>f.after.exactProviderKickoffEvidence.header.competitions[0].competitors[0].score='9'}))test('new certificate rejects '+name,()=>{const f=kickoffAddition();mutate(f);assert.equal(run(f).boundedTruthQualified,false)});
