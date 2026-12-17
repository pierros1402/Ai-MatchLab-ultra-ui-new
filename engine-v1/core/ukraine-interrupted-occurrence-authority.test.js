import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyUkraineInterruptedOccurrence as classify} from './ukraine-interrupted-occurrence-authority.js';
const records=[
  {
    "day": "2026-10-10",
    "cp": "data/canonical-fixtures/2026-10-10/ukr.1.json",
    "fp": "data/final-results/2026-10-10/cid_ukr1_obolon_kryvbas_20261010.json",
    "canonicalBlob": "06007843eb17361dc2e5e7a67c1136422bf1eec2",
    "finalBlob": "cadfa931a3ed7665198cfeb33e7beed479b96689",
    "canonical": {
      "canonicalId": "cid_ukr1_obolon_kryvbas_20261010",
      "matchId": "cid_ukr1_obolon_kryvbas_20261010",
      "matchKey": "cid_ukr1_obolon_kryvbas_20261010",
      "source": "flashscore",
      "sourceId": "8fOw4gjA",
      "sourceMatchId": "8fOw4gjA",
      "providerIds": {
        "flashscore": "8fOw4gjA"
      },
      "leagueSlug": "ukr.1",
      "leagueName": "Premier League",
      "dayKey": "2026-10-10",
      "fetchedDayKey": "2026-10-25",
      "kickoffUtc": "2026-10-10T10:00:00.000Z",
      "homeTeam": "Obolon",
      "awayTeam": "Kryvbas",
      "venue": null,
      "firstSeenAt": "2026-10-08T21:48:02.875Z",
      "lastSeenAt": "2026-10-10T18:59:58.724Z",
      "status": "FT",
      "statusType": "STATUS_FINAL",
      "rawStatus": "STATUS_FINAL",
      "minute": "FT",
      "scoreHome": 0,
      "scoreAway": 0,
      "penalties": null,
      "decidedBy": null
    },
    "final": {
      "schema": "ai-matchlab.verified-final-result.v1",
      "verifiedFinalTruth": true,
      "date": "2026-10-10",
      "dayKey": "2026-10-10",
      "matchId": "cid_ukr1_obolon_kryvbas_20261010",
      "leagueSlug": "ukr.1",
      "leagueName": "Premier League",
      "country": "Ukraine",
      "homeTeam": "Obolon",
      "awayTeam": "Kryvbas",
      "homeScore": 1,
      "awayScore": 0,
      "scoreHome": 1,
      "scoreAway": 0,
      "finalScore": {
        "homeScore": 1,
        "awayScore": 0,
        "home": 1,
        "away": 0,
        "scoreKey": "1-0"
      },
      "scoreKey": "1-0",
      "kickoffUtc": "2026-10-10T10:00:00.000Z",
      "finalTruthVerdict": "verified_final_result",
      "verdict": "verified_final_result",
      "sourceCount": 1,
      "independentSourceCount": 1,
      "source": "flashscore_same_day_exact_team_match",
      "sources": [
        {
          "provider": "flashscore",
          "providerMatchId": "8fOw4gjA",
          "finished": true,
          "playedFinal": true,
          "nonPlayedTerminal": false,
          "statusCode": "3",
          "statusDetailCode": "36",
          "country": "Ukraine",
          "leagueName": "Premier League",
          "leaguePath": "/football/ukraine/premier-league/",
          "home": "Obolon",
          "away": "Kryvbas",
          "scoreHome": 1,
          "scoreAway": 0,
          "kickoffUtc": "2026-10-10T10:00:00.000Z",
          "scoreKey": "1-0"
        }
      ],
      "verification": {
        "verdict": "verified_final_result",
        "finalTruthVerdict": "verified_final_result",
        "state": "verified_final_result",
        "method": "flashscore_same_day_exact_team_match",
        "sourceCount": 1,
        "independentSourceCount": 1,
        "generatedAt": "2026-10-10T13:03:52.770Z"
      },
      "settlement": {
        "finalTruthVerdict": "verified_final_result",
        "state": "verified_final_result"
      },
      "generatedAt": "2026-10-10T13:03:52.770Z",
      "terminalScoreRevision": {
        "policyVersion": "flashscore-terminal-revision-v1",
        "state": "APPLIED",
        "appliedAt": "2026-10-10T13:04:01.205Z",
        "provider": "flashscore",
        "providerMatchId": "8fOw4gjA",
        "previousScore": "0-0",
        "correctedScore": "1-0",
        "firstObservedAt": "2026-10-10T12:55:04.888Z",
        "lastObservedAt": "2026-10-10T13:04:01.205Z",
        "observationCount": 2,
        "stableForMs": 536317,
        "oddsUsed": false
      }
    }
  },
  {
    "day": "2026-12-09",
    "cp": "data/canonical-fixtures/2026-12-09/ukr.1.json",
    "fp": "data/final-results/2026-12-09/cid_ukr1_obolon_kryvbas_20261209.json",
    "canonicalBlob": "b8c0cb1fe4ed0db3d6cfbac58e79a65b6ec82098",
    "finalBlob": "34434e9fdcdd41beedd9d624e1b46dbed57dea48",
    "canonical": {
      "canonicalId": "cid_ukr1_obolon_kryvbas_20261209",
      "matchId": "cid_ukr1_obolon_kryvbas_20261209",
      "matchKey": "cid_ukr1_obolon_kryvbas_20261209",
      "source": "flashscore",
      "sourceId": "8fOw4gjA",
      "sourceMatchId": "8fOw4gjA",
      "providerIds": {
        "flashscore": "8fOw4gjA"
      },
      "leagueSlug": "ukr.1",
      "leagueName": "Premier League",
      "dayKey": "2026-12-09",
      "fetchedDayKey": "2026-12-09",
      "kickoffUtc": "2026-12-09T11:00:00.000Z",
      "homeTeam": "Obolon",
      "awayTeam": "Kryvbas",
      "providerTeamIds": {
        "flashscore": {
          "home": "bN0dYbAh",
          "away": "2gUHsxs4"
        }
      },
      "venue": null,
      "firstSeenAt": "2026-12-08T22:25:26.932Z",
      "lastSeenAt": "2026-12-09T12:04:10.382Z",
      "status": "FT",
      "statusType": "STATUS_FINAL",
      "rawStatus": "STATUS_FINAL",
      "minute": "FT",
      "scoreHome": 2,
      "scoreAway": 0
    },
    "final": {
      "schema": "ai-matchlab.verified-final-result.v1",
      "verifiedFinalTruth": true,
      "date": "2026-12-09",
      "dayKey": "2026-12-09",
      "matchId": "cid_ukr1_obolon_kryvbas_20261209",
      "leagueSlug": "ukr.1",
      "leagueName": "Premier League",
      "country": "Ukraine",
      "homeTeam": "Obolon",
      "awayTeam": "Kryvbas",
      "homeScore": 2,
      "awayScore": 0,
      "scoreHome": 2,
      "scoreAway": 0,
      "finalScore": {
        "homeScore": 2,
        "awayScore": 0,
        "home": 2,
        "away": 0,
        "scoreKey": "2-0"
      },
      "scoreKey": "2-0",
      "kickoffUtc": "2026-12-09T11:00:00.000Z",
      "finalTruthVerdict": "verified_final_result",
      "verdict": "verified_final_result",
      "sourceCount": 1,
      "independentSourceCount": 1,
      "source": "flashscore_same_day_exact_team_match",
      "sources": [
        {
          "provider": "flashscore",
          "providerMatchId": "8fOw4gjA",
          "finished": true,
          "playedFinal": true,
          "nonPlayedTerminal": false,
          "statusCode": "3",
          "statusDetailCode": "3",
          "country": "Ukraine",
          "leagueName": "Premier League",
          "leaguePath": "/football/ukraine/premier-league/",
          "home": "Obolon",
          "away": "Kryvbas",
          "scoreHome": 2,
          "scoreAway": 0,
          "kickoffUtc": "2026-12-09T11:00:00.000Z",
          "scoreKey": "2-0"
        }
      ],
      "verification": {
        "verdict": "verified_final_result",
        "finalTruthVerdict": "verified_final_result",
        "state": "verified_final_result",
        "method": "flashscore_same_day_exact_team_match",
        "sourceCount": 1,
        "independentSourceCount": 1,
        "generatedAt": "2026-12-09T12:04:16.701Z"
      },
      "settlement": {
        "finalTruthVerdict": "verified_final_result",
        "state": "verified_final_result"
      },
      "generatedAt": "2026-12-09T12:04:16.701Z"
    }
  }
];
const input=()=>({native:'8fOw4gjA',canonicalRows:records.map(x=>structuredClone(x.canonical)),finalRows:records.map(x=>structuredClone(x.final))});
test('exact interrupted match is read-only and counts one completion candidate',()=>{const x=input(),before=JSON.stringify(x),r=classify(x);assert.equal(r.status,'EXACT_INTERRUPTED_OCCURRENCE_CANDIDATE');assert.deepEqual(r.halfTime,[1,0]);assert.deepEqual(r.finalScore,[2,0]);assert.notEqual(r.excludedIndependentFinalId,r.selectedCompletionFinalId);assert.equal(r.applicationAuthorized,false);assert.equal(r.canonicalWrites,0);assert.equal(JSON.stringify(x),before);x.canonicalRows.reverse();x.finalRows.reverse();assert.deepEqual(classify(x),r);});
for(const [name,mutate] of [
 ['native',x=>x.native='Other123'],
 ['duplicate canonical',x=>x.canonicalRows.push(x.canonicalRows[0])],
 ['third native',x=>x.canonicalRows.push({...x.canonicalRows[0],canonicalId:'cid_other'})],
 ['duplicate final',x=>x.finalRows.push(x.finalRows[0])],
 ['missing prior',x=>x.finalRows.shift()],
 ['changed partial score',x=>x.finalRows[0].scoreHome=2],
 ['changed completion score',x=>x.finalRows[1].scoreAway=1],
 ['changed kickoff',x=>x.canonicalRows[0].kickoffUtc='2026-10-11T10:00:00Z'],
 ['changed team',x=>x.canonicalRows[1].awayTeam='Other'],
 ['changed source status',x=>x.finalRows[0].sources[0].statusDetailCode='3'],
 ['changed truth',x=>x.finalRows[1].verifiedFinalTruth=false],
 ['changed revision',x=>x.finalRows[0].terminalScoreRevision.observationCount=3],
 ['conflict',x=>x.canonicalRows[1].hasConflict=true]
])test('reject '+name,()=>{const x=input();mutate(x);assert.equal(classify(x).status,'HOLD');});
