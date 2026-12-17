import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileVerifiedFinalProviderIdentity} from './verified-final-provider-identity.js';

const kickoffUtc='2026-12-10T20:00:00Z',native='YHsyk4un',canonicalId='cid_uefaeuropaconf_lincolnredimps_midtjylland_20261210';
const c={canonicalId,kickoffUtc,leagueSlug:'uefa.europa.conf',homeTeam:'Lincoln Red Imps',awayTeam:'FC Midtjylland',status:'FT',scoreHome:0,scoreAway:4,source:'espn',sourceMatchId:'401915798',providerIds:{espn:'401915798'}};
const f={schema:'ai-matchlab.verified-final-result.v1',verifiedFinalTruth:true,matchId:canonicalId,kickoffUtc,leagueSlug:c.leagueSlug,homeTeam:c.homeTeam,awayTeam:c.awayTeam,scoreHome:0,scoreAway:4,verdict:'verified_final_result',finalTruthVerdict:'verified_final_result',independentSourceCount:2,verification:{method:'terminal_score_sources_converged',checks:{terminalScoresConverged:true,teamPairMatched:true,flashscoreSameDayTeamMatch:true}},sources:[{provider:'espn',providerMatchId:'401915798',canonicalId,home:c.homeTeam,away:c.awayTeam,kickoffUtc,scoreHome:0,scoreAway:4},{provider:'flashscore',providerMatchId:native,leaguePath:'/football/europe/conference-league/',leagueName:'Conference League - League phase - Round 5',home:'Lincoln Red Imps',away:'Midtjylland',kickoffUtc,scoreHome:0,scoreAway:4}]};
const run=(patch={})=>{const candidate={...f,sources:[f.sources[0],{...f.sources[1],...patch}]};return reconcileVerifiedFinalProviderIdentity(c,candidate,native,[c],[candidate]);};
test('modern Conference League path with exact league phase binds existing final',()=>{assert.equal(run().ok,true);});
test('qualification, unknown phase and missing label cannot bind league-phase final',()=>{for(const leagueName of ['Conference League - Qualification - Round 2','Conference League - Unknown stage',''])assert.equal(run({leagueName}).reason,'SOURCE_COMPETITION_OR_TEAMS_MISMATCH');});
test('modern path cannot override different competition or score conflict',()=>{assert.equal(run({leaguePath:'/football/europe/champions-league/'}).ok,false);assert.equal(run({scoreAway:3}).ok,false);});
