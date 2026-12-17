import {isDeepStrictEqual} from 'node:util';
// Exact scope, read-only projection; no production settlement authorization.
const evidence={
  "schema": "ai-matchlab.interrupted-occurrence-authority-candidate.v1",
  "base": "2021a3700f1bcdbd3870579c32fb10b2150fc403",
  "native": "8fOw4gjA",
  "authority": {
    "url": "https://upl.ua/en/report/view/15940/review",
    "publisher": "Ukrainian Premier League",
    "published": "2026-12-09",
    "competition": "UPL 2026/27",
    "round": 8,
    "matchNumber": 59,
    "originalDate": "2026-10-10",
    "resumedDate": "2026-12-09",
    "halfTime": [
      1,
      0
    ],
    "finalScore": [
      2,
      0
    ],
    "reason": "prolonged air raid warning prevented second half on original date"
  },
  "records": [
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
  ],
  "applicationAuthorized": false
};
export function classifyUkraineInterruptedOccurrence({native,canonicalRows,finalRows}){
 const hold=reason=>({status:'HOLD',reason,applicationAuthorized:false,canonicalWrites:0});
 if(native!==evidence.native||!Array.isArray(canonicalRows)||!Array.isArray(finalRows))return hold('INVALID_SCOPE');
 const [first,last]=evidence.records;
 const ids=c=>[c.providerIds?.flashscore,c.source==='flashscore'?(c.sourceMatchId||c.sourceId):null].filter(Boolean);
 const cs=canonicalRows.filter(c=>ids(c).includes(native)||[first.canonical.canonicalId,last.canonical.canonicalId].includes(c.canonicalId));
 const fs=finalRows.filter(f=>[first.final.matchId,last.final.matchId].includes(f.matchId||f.canonicalId)||f.sources?.some(s=>s.provider==='flashscore'&&s.providerMatchId===native));
 if(cs.length!==2||fs.length!==2)return hold('CLAIM_MULTIPLICITY');
 for(const r of evidence.records){
  const cc=cs.filter(c=>c.canonicalId===r.canonical.canonicalId),ff=fs.filter(f=>(f.matchId||f.canonicalId)===r.final.matchId);
  if(cc.length!==1||ff.length!==1||!isDeepStrictEqual(cc[0],r.canonical)||!isDeepStrictEqual(ff[0],r.final))return hold('EVIDENCE_DRIFT');
 }
 return {status:'EXACT_INTERRUPTED_OCCURRENCE_CANDIDATE',reason:null,originalCanonicalId:first.canonical.canonicalId,completionCanonicalId:last.canonical.canonicalId,originalKickoffUtc:first.canonical.kickoffUtc,resumedKickoffUtc:last.canonical.kickoffUtc,halfTime:[1,0],finalScore:[2,0],excludedIndependentFinalId:first.final.matchId,selectedCompletionFinalId:last.final.matchId,applicationAuthorized:false,canonicalWrites:0};
}
