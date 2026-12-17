// Candidate-only, explicit immutable event scope. No inference from date alone.
// External evidence manifest 6c570f0e86d2345a8b57d078d127ac38d3fcf931; no fabricated provider status.
// Does not mutate rows or authorize production writes.
import {isDeepStrictEqual} from 'node:util';
const records=[
  {
    "native": "I1ZKR355",
    "prior": {
      "canonicalId": "cid_gab1_stademigoveen_libreville_20261010",
      "matchId": "cid_gab1_stademigoveen_libreville_20261010",
      "matchKey": "cid_gab1_stademigoveen_libreville_20261010",
      "source": "flashscore",
      "sourceId": "I1ZKR355",
      "sourceMatchId": "I1ZKR355",
      "providerIds": {
        "flashscore": "I1ZKR355"
      },
      "leagueSlug": "gab.1",
      "leagueName": "Championnat D1",
      "dayKey": "2026-10-10",
      "fetchedDayKey": "2026-10-23",
      "kickoffUtc": "2026-10-10T14:30:00.000Z",
      "homeTeam": "Stade Migoveen",
      "awayTeam": "FC Libreville",
      "scoreHome": null,
      "scoreAway": null,
      "penalties": null,
      "decidedBy": null,
      "status": "STATUS_SCHEDULED",
      "rawStatus": "STATUS_SCHEDULED",
      "minute": null,
      "venue": null,
      "firstSeenAt": "2026-10-08T21:49:04.287Z",
      "lastSeenAt": "2026-10-08T21:49:04.796Z"
    },
    "played": {
      "canonicalId": "cid_gab1_stademigoveen_libreville_20261206",
      "matchId": "cid_gab1_stademigoveen_libreville_20261206",
      "matchKey": "cid_gab1_stademigoveen_libreville_20261206",
      "source": "flashscore",
      "sourceId": "I1ZKR355",
      "sourceMatchId": "I1ZKR355",
      "providerIds": {
        "flashscore": "I1ZKR355"
      },
      "leagueSlug": "gab.1",
      "leagueName": "Championnat D1",
      "dayKey": "2026-12-06",
      "fetchedDayKey": "2026-12-06",
      "kickoffUtc": "2026-12-06T14:30:00.000Z",
      "homeTeam": "Stade Migoveen",
      "awayTeam": "FC Libreville",
      "providerTeamIds": {
        "flashscore": {
          "home": "x2vWxpKh",
          "away": "27oM5UO0"
        }
      },
      "venue": null,
      "firstSeenAt": "2026-12-05T12:59:02.749Z",
      "lastSeenAt": "2026-12-06T17:40:45.131Z",
      "status": "FT",
      "statusType": "STATUS_FINAL",
      "rawStatus": "STATUS_FINAL",
      "minute": "FT",
      "scoreHome": 0,
      "scoreAway": 2
    },
    "final": {
      "schema": "ai-matchlab.verified-final-result.v1",
      "verifiedFinalTruth": true,
      "date": "2026-12-06",
      "dayKey": "2026-12-06",
      "matchId": "cid_gab1_stademigoveen_libreville_20261206",
      "leagueSlug": "gab.1",
      "leagueName": "Championnat D1",
      "country": "Gabon",
      "homeTeam": "Stade Migoveen",
      "awayTeam": "FC Libreville",
      "homeScore": 0,
      "awayScore": 2,
      "scoreHome": 0,
      "scoreAway": 2,
      "finalScore": {
        "homeScore": 0,
        "awayScore": 2,
        "home": 0,
        "away": 2,
        "scoreKey": "0-2"
      },
      "scoreKey": "0-2",
      "kickoffUtc": "2026-12-06T14:30:00.000Z",
      "finalTruthVerdict": "verified_final_result",
      "verdict": "verified_final_result",
      "sourceCount": 1,
      "independentSourceCount": 1,
      "source": "flashscore_same_day_exact_team_match",
      "sources": [
        {
          "provider": "flashscore",
          "providerMatchId": "I1ZKR355",
          "finished": true,
          "playedFinal": true,
          "nonPlayedTerminal": false,
          "statusCode": "3",
          "statusDetailCode": "3",
          "country": "Gabon",
          "leagueName": "Championnat D1",
          "leaguePath": "/football/gabon/championnat-d1/",
          "home": "Stade Migoveen",
          "away": "FC Libreville",
          "scoreHome": 0,
          "scoreAway": 2,
          "kickoffUtc": "2026-12-06T14:30:00.000Z",
          "scoreKey": "0-2"
        }
      ],
      "verification": {
        "verdict": "verified_final_result",
        "finalTruthVerdict": "verified_final_result",
        "state": "verified_final_result",
        "method": "flashscore_same_day_exact_team_match",
        "sourceCount": 1,
        "independentSourceCount": 1,
        "generatedAt": "2026-12-12T06:44:37.976Z"
      },
      "settlement": {
        "finalTruthVerdict": "verified_final_result",
        "state": "verified_final_result"
      },
      "generatedAt": "2026-12-12T06:44:37.976Z",
      "terminalScoreRevision": {
        "policyVersion": "flashscore-terminal-revision-v1",
        "state": "APPLIED",
        "appliedAt": "2026-12-12T06:44:46.835Z",
        "provider": "flashscore",
        "providerMatchId": "I1ZKR355",
        "previousScore": "0-1",
        "correctedScore": "0-2",
        "firstObservedAt": "2026-12-12T04:13:42.412Z",
        "lastObservedAt": "2026-12-12T06:44:46.835Z",
        "observationCount": 3,
        "stableForMs": 9064423,
        "oddsUsed": false
      }
    },
    "authorityKind": "LEAGUE_START_RESCHEDULE",
    "authorityUrls": [
      "https://agpgabon.ga/gabon-football-la-linafp-suspend-le-processus-de-lancement-des-championnats-de-d1-et-d2/",
      "https://agpgabon.ga/gabon-national-foot-1-et-2-la-linafp-devoile-le-nouveau-calendrier-de-la-saison-2026-2027/",
      "https://afreeque.com/fr/football/competition/championnat-du-gabon/journee-1"
    ]
  },
  {
    "native": "QRxTPszI",
    "prior": {
      "canonicalId": "cid_gab1_lozo_pelicanlambarene_20261010",
      "matchId": "cid_gab1_lozo_pelicanlambarene_20261010",
      "matchKey": "cid_gab1_lozo_pelicanlambarene_20261010",
      "source": "flashscore",
      "sourceId": "QRxTPszI",
      "sourceMatchId": "QRxTPszI",
      "providerIds": {
        "flashscore": "QRxTPszI"
      },
      "leagueSlug": "gab.1",
      "leagueName": "Championnat D1",
      "dayKey": "2026-10-10",
      "fetchedDayKey": "2026-10-23",
      "kickoffUtc": "2026-10-10T14:30:00.000Z",
      "homeTeam": "Lozo",
      "awayTeam": "Pelican Lambarene",
      "scoreHome": null,
      "scoreAway": null,
      "penalties": null,
      "decidedBy": null,
      "status": "STATUS_SCHEDULED",
      "rawStatus": "STATUS_SCHEDULED",
      "minute": null,
      "venue": null,
      "firstSeenAt": "2026-10-08T21:49:04.271Z",
      "lastSeenAt": "2026-10-08T21:49:04.792Z"
    },
    "played": {
      "canonicalId": "cid_gab1_lozo_pelicanlambarene_20261205",
      "matchId": "cid_gab1_lozo_pelicanlambarene_20261205",
      "matchKey": "cid_gab1_lozo_pelicanlambarene_20261205",
      "source": "flashscore",
      "sourceId": "QRxTPszI",
      "sourceMatchId": "QRxTPszI",
      "providerIds": {
        "flashscore": "QRxTPszI"
      },
      "leagueSlug": "gab.1",
      "leagueName": "Championnat D1",
      "dayKey": "2026-12-05",
      "fetchedDayKey": "2026-12-05",
      "kickoffUtc": "2026-12-05T14:30:00.000Z",
      "homeTeam": "Lozo",
      "awayTeam": "Pelican Lambarene",
      "providerTeamIds": {
        "flashscore": {
          "home": "pOsFYKgh",
          "away": "Sx2uqCCs"
        }
      },
      "venue": null,
      "firstSeenAt": "2026-12-04T22:50:32.322Z",
      "lastSeenAt": "2026-12-05T18:51:00.486Z",
      "status": "FT",
      "statusType": "STATUS_FINAL",
      "rawStatus": "STATUS_FINAL",
      "minute": "FT",
      "scoreHome": 1,
      "scoreAway": 0
    },
    "final": {
      "schema": "ai-matchlab.verified-final-result.v1",
      "verifiedFinalTruth": true,
      "date": "2026-12-05",
      "dayKey": "2026-12-05",
      "matchId": "cid_gab1_lozo_pelicanlambarene_20261205",
      "leagueSlug": "gab.1",
      "leagueName": "Championnat D1",
      "country": "Gabon",
      "homeTeam": "Lozo",
      "awayTeam": "Pelican Lambarene",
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
      "kickoffUtc": "2026-12-05T14:30:00.000Z",
      "finalTruthVerdict": "verified_final_result",
      "verdict": "verified_final_result",
      "sourceCount": 1,
      "independentSourceCount": 1,
      "source": "flashscore_same_day_exact_team_match",
      "sources": [
        {
          "provider": "flashscore",
          "providerMatchId": "QRxTPszI",
          "finished": true,
          "playedFinal": true,
          "nonPlayedTerminal": false,
          "statusCode": "3",
          "statusDetailCode": "3",
          "country": "Gabon",
          "leagueName": "Championnat D1",
          "leaguePath": "/football/gabon/championnat-d1/",
          "home": "Lozo",
          "away": "Pelican Lambarene",
          "scoreHome": 1,
          "scoreAway": 0,
          "kickoffUtc": "2026-12-05T14:30:00.000Z",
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
        "generatedAt": "2026-12-12T04:01:50.983Z"
      },
      "settlement": {
        "finalTruthVerdict": "verified_final_result",
        "state": "verified_final_result"
      },
      "generatedAt": "2026-12-12T04:01:50.983Z"
    },
    "authorityKind": "LEAGUE_START_RESCHEDULE",
    "authorityUrls": [
      "https://agpgabon.ga/gabon-football-la-linafp-suspend-le-processus-de-lancement-des-championnats-de-d1-et-d2/",
      "https://agpgabon.ga/gabon-national-foot-1-et-2-la-linafp-devoile-le-nouveau-calendrier-de-la-saison-2026-2027/",
      "https://afreeque.com/fr/football/competition/championnat-du-gabon/journee-1"
    ]
  },
  {
    "native": "roI0vskB",
    "prior": {
      "canonicalId": "cid_gab1_missile_vautour_20261011",
      "matchId": "cid_gab1_missile_vautour_20261011",
      "matchKey": "cid_gab1_missile_vautour_20261011",
      "source": "flashscore",
      "sourceId": "roI0vskB",
      "sourceMatchId": "roI0vskB",
      "providerIds": {
        "flashscore": "roI0vskB"
      },
      "leagueSlug": "gab.1",
      "leagueName": "Championnat D1",
      "dayKey": "2026-10-11",
      "fetchedDayKey": "2026-10-23",
      "kickoffUtc": "2026-10-11T14:30:00.000Z",
      "homeTeam": "Missile",
      "awayTeam": "Vautour",
      "scoreHome": null,
      "scoreAway": null,
      "penalties": null,
      "decidedBy": null,
      "status": "STATUS_SCHEDULED",
      "rawStatus": "STATUS_SCHEDULED",
      "minute": null,
      "venue": null,
      "firstSeenAt": "2026-10-08T21:49:04.290Z",
      "lastSeenAt": "2026-10-08T21:49:04.799Z"
    },
    "played": {
      "canonicalId": "cid_gab1_missile_vautour_20261206",
      "matchId": "cid_gab1_missile_vautour_20261206",
      "matchKey": "cid_gab1_missile_vautour_20261206",
      "source": "flashscore",
      "sourceId": "roI0vskB",
      "sourceMatchId": "roI0vskB",
      "providerIds": {
        "flashscore": "roI0vskB"
      },
      "leagueSlug": "gab.1",
      "leagueName": "Championnat D1",
      "dayKey": "2026-12-06",
      "fetchedDayKey": "2026-12-06",
      "kickoffUtc": "2026-12-06T14:30:00.000Z",
      "homeTeam": "Missile",
      "awayTeam": "Vautour",
      "providerTeamIds": {
        "flashscore": {
          "home": "4nExu4X3",
          "away": "E7n1cgwO"
        }
      },
      "venue": null,
      "firstSeenAt": "2026-12-05T12:59:02.747Z",
      "lastSeenAt": "2026-12-06T17:40:45.131Z",
      "status": "FT",
      "statusType": "STATUS_FINAL",
      "rawStatus": "STATUS_FINAL",
      "minute": "FT",
      "scoreHome": 1,
      "scoreAway": 1
    },
    "final": {
      "schema": "ai-matchlab.verified-final-result.v1",
      "verifiedFinalTruth": true,
      "date": "2026-12-06",
      "dayKey": "2026-12-06",
      "matchId": "cid_gab1_missile_vautour_20261206",
      "leagueSlug": "gab.1",
      "leagueName": "Championnat D1",
      "country": "Gabon",
      "homeTeam": "Missile",
      "awayTeam": "Vautour",
      "homeScore": 1,
      "awayScore": 1,
      "scoreHome": 1,
      "scoreAway": 1,
      "finalScore": {
        "homeScore": 1,
        "awayScore": 1,
        "home": 1,
        "away": 1,
        "scoreKey": "1-1"
      },
      "scoreKey": "1-1",
      "kickoffUtc": "2026-12-06T14:30:00.000Z",
      "finalTruthVerdict": "verified_final_result",
      "verdict": "verified_final_result",
      "sourceCount": 1,
      "independentSourceCount": 1,
      "source": "flashscore_same_day_exact_team_match",
      "sources": [
        {
          "provider": "flashscore",
          "providerMatchId": "roI0vskB",
          "finished": true,
          "playedFinal": true,
          "nonPlayedTerminal": false,
          "statusCode": "3",
          "statusDetailCode": "3",
          "country": "Gabon",
          "leagueName": "Championnat D1",
          "leaguePath": "/football/gabon/championnat-d1/",
          "home": "Missile",
          "away": "Vautour",
          "scoreHome": 1,
          "scoreAway": 1,
          "kickoffUtc": "2026-12-06T14:30:00.000Z",
          "scoreKey": "1-1"
        }
      ],
      "verification": {
        "verdict": "verified_final_result",
        "finalTruthVerdict": "verified_final_result",
        "state": "verified_final_result",
        "method": "flashscore_same_day_exact_team_match",
        "sourceCount": 1,
        "independentSourceCount": 1,
        "generatedAt": "2026-12-06T17:09:40.166Z"
      },
      "settlement": {
        "finalTruthVerdict": "verified_final_result",
        "state": "verified_final_result"
      },
      "generatedAt": "2026-12-06T17:09:40.166Z"
    },
    "authorityKind": "LEAGUE_START_RESCHEDULE",
    "authorityUrls": [
      "https://agpgabon.ga/gabon-football-la-linafp-suspend-le-processus-de-lancement-des-championnats-de-d1-et-d2/",
      "https://agpgabon.ga/gabon-national-foot-1-et-2-la-linafp-devoile-le-nouveau-calendrier-de-la-saison-2026-2027/",
      "https://afreeque.com/fr/football/competition/championnat-du-gabon/journee-1"
    ]
  },
  {
    "native": "plyDTPzg",
    "prior": {
      "canonicalId": "cid_gab1_mounana_mangasport_20261010",
      "matchId": "cid_gab1_mounana_mangasport_20261010",
      "matchKey": "cid_gab1_mounana_mangasport_20261010",
      "source": "flashscore",
      "sourceId": "plyDTPzg",
      "sourceMatchId": "plyDTPzg",
      "providerIds": {
        "flashscore": "plyDTPzg"
      },
      "leagueSlug": "gab.1",
      "leagueName": "Championnat D1",
      "dayKey": "2026-10-10",
      "fetchedDayKey": "2026-10-23",
      "kickoffUtc": "2026-10-10T14:30:00.000Z",
      "homeTeam": "CF Mounana",
      "awayTeam": "Mangasport",
      "scoreHome": null,
      "scoreAway": null,
      "penalties": null,
      "decidedBy": null,
      "status": "STATUS_SCHEDULED",
      "rawStatus": "STATUS_SCHEDULED",
      "minute": null,
      "venue": null,
      "firstSeenAt": "2026-10-08T21:49:04.270Z",
      "lastSeenAt": "2026-10-08T21:49:04.790Z"
    },
    "played": {
      "canonicalId": "cid_gab1_mounana_mangasport_20261128",
      "matchId": "cid_gab1_mounana_mangasport_20261128",
      "matchKey": "cid_gab1_mounana_mangasport_20261128",
      "source": "flashscore",
      "sourceId": "plyDTPzg",
      "sourceMatchId": "plyDTPzg",
      "providerIds": {
        "flashscore": "plyDTPzg"
      },
      "leagueSlug": "gab.1",
      "leagueName": "Championnat D1",
      "dayKey": "2026-11-28",
      "fetchedDayKey": "2026-12-12",
      "kickoffUtc": "2026-11-28T14:30:00.000Z",
      "homeTeam": "CF Mounana",
      "awayTeam": "Mangasport",
      "venue": null,
      "firstSeenAt": "2026-11-25T23:51:44.852Z",
      "lastSeenAt": "2026-11-28T16:50:46.497Z",
      "status": "FT",
      "statusType": "STATUS_FINAL",
      "rawStatus": "STATUS_FINAL",
      "minute": "FT",
      "scoreHome": 1,
      "scoreAway": 3,
      "providerTeamIds": {
        "flashscore": {
          "home": "IHXzQQX4",
          "away": "tjpnpSxo"
        }
      },
      "providerTeamIdentityEvidence": {
        "flashscore": {
          "schema": "ai-matchlab.exact-native-provider-team-identity-backfill.v1",
          "provider": "flashscore",
          "providerFixtureId": "plyDTPzg",
          "providerCompetitionId": "QVYZb73U",
          "canonicalId": "cid_gab1_mounana_mangasport_20261128",
          "leagueSlug": "gab.1",
          "dayKey": "2026-11-28",
          "kickoffUtc": "2026-11-28T14:30:00.000Z",
          "discoveryHash": "3f8c1830353d00fdf688c1117d23c86ef1aae1212d20fcee001aa688808c4e5a",
          "observedAt": "2026-11-28T19:53:40.257Z",
          "exactProviderFixtureId": true,
          "exactSides": true,
          "canonicalTruthUnchanged": true
        }
      }
    },
    "final": {
      "schema": "ai-matchlab.verified-final-result.v1",
      "verifiedFinalTruth": true,
      "date": "2026-11-28",
      "dayKey": "2026-11-28",
      "matchId": "cid_gab1_mounana_mangasport_20261128",
      "leagueSlug": "gab.1",
      "leagueName": "Championnat D1",
      "country": "Gabon",
      "homeTeam": "CF Mounana",
      "awayTeam": "Mangasport",
      "homeScore": 1,
      "awayScore": 3,
      "scoreHome": 1,
      "scoreAway": 3,
      "finalScore": {
        "homeScore": 1,
        "awayScore": 3,
        "home": 1,
        "away": 3,
        "scoreKey": "1-3"
      },
      "scoreKey": "1-3",
      "kickoffUtc": "2026-11-28T14:30:00.000Z",
      "finalTruthVerdict": "verified_final_result",
      "verdict": "verified_final_result",
      "sourceCount": 1,
      "independentSourceCount": 1,
      "source": "flashscore_same_day_exact_team_match",
      "sources": [
        {
          "provider": "flashscore",
          "providerMatchId": "plyDTPzg",
          "finished": true,
          "playedFinal": true,
          "nonPlayedTerminal": false,
          "statusCode": "3",
          "statusDetailCode": "3",
          "country": "Gabon",
          "leagueName": "Championnat D1",
          "leaguePath": "/football/gabon/championnat-d1/",
          "home": "CF Mounana",
          "away": "Mangasport",
          "scoreHome": 1,
          "scoreAway": 3,
          "kickoffUtc": "2026-11-28T14:30:00.000Z",
          "scoreKey": "1-3"
        }
      ],
      "verification": {
        "verdict": "verified_final_result",
        "finalTruthVerdict": "verified_final_result",
        "state": "verified_final_result",
        "method": "flashscore_same_day_exact_team_match",
        "sourceCount": 1,
        "independentSourceCount": 1,
        "generatedAt": "2026-11-28T16:51:02.534Z"
      },
      "settlement": {
        "finalTruthVerdict": "verified_final_result",
        "state": "verified_final_result"
      },
      "generatedAt": "2026-11-28T16:51:02.534Z"
    },
    "authorityKind": "LEAGUE_START_RESCHEDULE",
    "authorityUrls": [
      "https://agpgabon.ga/gabon-football-la-linafp-suspend-le-processus-de-lancement-des-championnats-de-d1-et-d2/",
      "https://agpgabon.ga/gabon-national-foot-1-et-2-la-linafp-devoile-le-nouveau-calendrier-de-la-saison-2026-2027/",
      "https://afreeque.com/fr/football/competition/championnat-du-gabon/journee-1"
    ]
  },
  {
    "native": "I1ZKR355",
    "prior": {
      "canonicalId": "cid_gab1_stademigoveen_libreville_20261128",
      "matchId": "cid_gab1_stademigoveen_libreville_20261128",
      "matchKey": "cid_gab1_stademigoveen_libreville_20261128",
      "source": "flashscore",
      "sourceId": "I1ZKR355",
      "sourceMatchId": "I1ZKR355",
      "providerIds": {
        "flashscore": "I1ZKR355"
      },
      "leagueSlug": "gab.1",
      "leagueName": "Championnat D1",
      "dayKey": "2026-11-28",
      "fetchedDayKey": "2026-12-12",
      "kickoffUtc": "2026-11-28T14:30:00.000Z",
      "homeTeam": "Stade Migoveen",
      "awayTeam": "FC Libreville",
      "scoreHome": null,
      "scoreAway": null,
      "penalties": null,
      "decidedBy": null,
      "status": "STATUS_SCHEDULED",
      "rawStatus": "STATUS_SCHEDULED",
      "minute": null,
      "venue": null,
      "firstSeenAt": "2026-11-26T16:39:40.272Z",
      "lastSeenAt": "2026-11-28T02:19:22.616Z",
      "providerTeamIds": {
        "flashscore": {
          "home": "x2vWxpKh",
          "away": "27oM5UO0"
        }
      },
      "providerTeamIdentityEvidence": {
        "flashscore": {
          "schema": "ai-matchlab.exact-native-provider-team-identity-backfill.v1",
          "provider": "flashscore",
          "providerFixtureId": "I1ZKR355",
          "providerCompetitionId": "QVYZb73U",
          "canonicalId": "cid_gab1_stademigoveen_libreville_20261128",
          "leagueSlug": "gab.1",
          "dayKey": "2026-11-28",
          "kickoffUtc": "2026-11-28T14:30:00.000Z",
          "discoveryHash": "3f8c1830353d00fdf688c1117d23c86ef1aae1212d20fcee001aa688808c4e5a",
          "observedAt": "2026-11-28T19:53:40.257Z",
          "exactProviderFixtureId": true,
          "exactSides": true,
          "canonicalTruthUnchanged": true
        }
      }
    },
    "played": {
      "canonicalId": "cid_gab1_stademigoveen_libreville_20261206",
      "matchId": "cid_gab1_stademigoveen_libreville_20261206",
      "matchKey": "cid_gab1_stademigoveen_libreville_20261206",
      "source": "flashscore",
      "sourceId": "I1ZKR355",
      "sourceMatchId": "I1ZKR355",
      "providerIds": {
        "flashscore": "I1ZKR355"
      },
      "leagueSlug": "gab.1",
      "leagueName": "Championnat D1",
      "dayKey": "2026-12-06",
      "fetchedDayKey": "2026-12-06",
      "kickoffUtc": "2026-12-06T14:30:00.000Z",
      "homeTeam": "Stade Migoveen",
      "awayTeam": "FC Libreville",
      "providerTeamIds": {
        "flashscore": {
          "home": "x2vWxpKh",
          "away": "27oM5UO0"
        }
      },
      "venue": null,
      "firstSeenAt": "2026-12-05T12:59:02.749Z",
      "lastSeenAt": "2026-12-06T17:40:45.131Z",
      "status": "FT",
      "statusType": "STATUS_FINAL",
      "rawStatus": "STATUS_FINAL",
      "minute": "FT",
      "scoreHome": 0,
      "scoreAway": 2
    },
    "final": {
      "schema": "ai-matchlab.verified-final-result.v1",
      "verifiedFinalTruth": true,
      "date": "2026-12-06",
      "dayKey": "2026-12-06",
      "matchId": "cid_gab1_stademigoveen_libreville_20261206",
      "leagueSlug": "gab.1",
      "leagueName": "Championnat D1",
      "country": "Gabon",
      "homeTeam": "Stade Migoveen",
      "awayTeam": "FC Libreville",
      "homeScore": 0,
      "awayScore": 2,
      "scoreHome": 0,
      "scoreAway": 2,
      "finalScore": {
        "homeScore": 0,
        "awayScore": 2,
        "home": 0,
        "away": 2,
        "scoreKey": "0-2"
      },
      "scoreKey": "0-2",
      "kickoffUtc": "2026-12-06T14:30:00.000Z",
      "finalTruthVerdict": "verified_final_result",
      "verdict": "verified_final_result",
      "sourceCount": 1,
      "independentSourceCount": 1,
      "source": "flashscore_same_day_exact_team_match",
      "sources": [
        {
          "provider": "flashscore",
          "providerMatchId": "I1ZKR355",
          "finished": true,
          "playedFinal": true,
          "nonPlayedTerminal": false,
          "statusCode": "3",
          "statusDetailCode": "3",
          "country": "Gabon",
          "leagueName": "Championnat D1",
          "leaguePath": "/football/gabon/championnat-d1/",
          "home": "Stade Migoveen",
          "away": "FC Libreville",
          "scoreHome": 0,
          "scoreAway": 2,
          "kickoffUtc": "2026-12-06T14:30:00.000Z",
          "scoreKey": "0-2"
        }
      ],
      "verification": {
        "verdict": "verified_final_result",
        "finalTruthVerdict": "verified_final_result",
        "state": "verified_final_result",
        "method": "flashscore_same_day_exact_team_match",
        "sourceCount": 1,
        "independentSourceCount": 1,
        "generatedAt": "2026-12-12T06:44:37.976Z"
      },
      "settlement": {
        "finalTruthVerdict": "verified_final_result",
        "state": "verified_final_result"
      },
      "generatedAt": "2026-12-12T06:44:37.976Z",
      "terminalScoreRevision": {
        "policyVersion": "flashscore-terminal-revision-v1",
        "state": "APPLIED",
        "appliedAt": "2026-12-12T06:44:46.835Z",
        "provider": "flashscore",
        "providerMatchId": "I1ZKR355",
        "previousScore": "0-1",
        "correctedScore": "0-2",
        "firstObservedAt": "2026-12-12T04:13:42.412Z",
        "lastObservedAt": "2026-12-12T06:44:46.835Z",
        "observationCount": 3,
        "stableForMs": 9064423,
        "oddsUsed": false
      }
    },
    "authorityKind": "ROUND_ONE_FIXTURE_DATE",
    "authorityUrls": [
      "https://afreeque.com/fr/football/competition/championnat-du-gabon/journee-1"
    ]
  },
  {
    "native": "QRxTPszI",
    "prior": {
      "canonicalId": "cid_gab1_lozo_pelicanlambarene_20261128",
      "matchId": "cid_gab1_lozo_pelicanlambarene_20261128",
      "matchKey": "cid_gab1_lozo_pelicanlambarene_20261128",
      "source": "flashscore",
      "sourceId": "QRxTPszI",
      "sourceMatchId": "QRxTPszI",
      "providerIds": {
        "flashscore": "QRxTPszI"
      },
      "leagueSlug": "gab.1",
      "leagueName": "Championnat D1",
      "dayKey": "2026-11-28",
      "fetchedDayKey": "2026-12-12",
      "kickoffUtc": "2026-11-28T14:30:00.000Z",
      "homeTeam": "Lozo",
      "awayTeam": "Pelican Lambarene",
      "scoreHome": null,
      "scoreAway": null,
      "penalties": null,
      "decidedBy": null,
      "status": "STATUS_SCHEDULED",
      "rawStatus": "STATUS_SCHEDULED",
      "minute": null,
      "venue": null,
      "firstSeenAt": "2026-11-26T16:39:40.262Z",
      "lastSeenAt": "2026-11-28T02:19:22.607Z",
      "providerTeamIds": {
        "flashscore": {
          "home": "pOsFYKgh",
          "away": "Sx2uqCCs"
        }
      },
      "providerTeamIdentityEvidence": {
        "flashscore": {
          "schema": "ai-matchlab.exact-native-provider-team-identity-backfill.v1",
          "provider": "flashscore",
          "providerFixtureId": "QRxTPszI",
          "providerCompetitionId": "QVYZb73U",
          "canonicalId": "cid_gab1_lozo_pelicanlambarene_20261128",
          "leagueSlug": "gab.1",
          "dayKey": "2026-11-28",
          "kickoffUtc": "2026-11-28T14:30:00.000Z",
          "discoveryHash": "3f8c1830353d00fdf688c1117d23c86ef1aae1212d20fcee001aa688808c4e5a",
          "observedAt": "2026-11-28T19:53:40.257Z",
          "exactProviderFixtureId": true,
          "exactSides": true,
          "canonicalTruthUnchanged": true
        }
      }
    },
    "played": {
      "canonicalId": "cid_gab1_lozo_pelicanlambarene_20261205",
      "matchId": "cid_gab1_lozo_pelicanlambarene_20261205",
      "matchKey": "cid_gab1_lozo_pelicanlambarene_20261205",
      "source": "flashscore",
      "sourceId": "QRxTPszI",
      "sourceMatchId": "QRxTPszI",
      "providerIds": {
        "flashscore": "QRxTPszI"
      },
      "leagueSlug": "gab.1",
      "leagueName": "Championnat D1",
      "dayKey": "2026-12-05",
      "fetchedDayKey": "2026-12-05",
      "kickoffUtc": "2026-12-05T14:30:00.000Z",
      "homeTeam": "Lozo",
      "awayTeam": "Pelican Lambarene",
      "providerTeamIds": {
        "flashscore": {
          "home": "pOsFYKgh",
          "away": "Sx2uqCCs"
        }
      },
      "venue": null,
      "firstSeenAt": "2026-12-04T22:50:32.322Z",
      "lastSeenAt": "2026-12-05T18:51:00.486Z",
      "status": "FT",
      "statusType": "STATUS_FINAL",
      "rawStatus": "STATUS_FINAL",
      "minute": "FT",
      "scoreHome": 1,
      "scoreAway": 0
    },
    "final": {
      "schema": "ai-matchlab.verified-final-result.v1",
      "verifiedFinalTruth": true,
      "date": "2026-12-05",
      "dayKey": "2026-12-05",
      "matchId": "cid_gab1_lozo_pelicanlambarene_20261205",
      "leagueSlug": "gab.1",
      "leagueName": "Championnat D1",
      "country": "Gabon",
      "homeTeam": "Lozo",
      "awayTeam": "Pelican Lambarene",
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
      "kickoffUtc": "2026-12-05T14:30:00.000Z",
      "finalTruthVerdict": "verified_final_result",
      "verdict": "verified_final_result",
      "sourceCount": 1,
      "independentSourceCount": 1,
      "source": "flashscore_same_day_exact_team_match",
      "sources": [
        {
          "provider": "flashscore",
          "providerMatchId": "QRxTPszI",
          "finished": true,
          "playedFinal": true,
          "nonPlayedTerminal": false,
          "statusCode": "3",
          "statusDetailCode": "3",
          "country": "Gabon",
          "leagueName": "Championnat D1",
          "leaguePath": "/football/gabon/championnat-d1/",
          "home": "Lozo",
          "away": "Pelican Lambarene",
          "scoreHome": 1,
          "scoreAway": 0,
          "kickoffUtc": "2026-12-05T14:30:00.000Z",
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
        "generatedAt": "2026-12-12T04:01:50.983Z"
      },
      "settlement": {
        "finalTruthVerdict": "verified_final_result",
        "state": "verified_final_result"
      },
      "generatedAt": "2026-12-12T04:01:50.983Z"
    },
    "authorityKind": "ROUND_ONE_FIXTURE_DATE",
    "authorityUrls": [
      "https://afreeque.com/fr/football/competition/championnat-du-gabon/journee-1"
    ]
  },
  {
    "native": "roI0vskB",
    "prior": {
      "canonicalId": "cid_gab1_missile_vautour_20261128",
      "matchId": "cid_gab1_missile_vautour_20261128",
      "matchKey": "cid_gab1_missile_vautour_20261128",
      "source": "flashscore",
      "sourceId": "roI0vskB",
      "sourceMatchId": "roI0vskB",
      "providerIds": {
        "flashscore": "roI0vskB"
      },
      "leagueSlug": "gab.1",
      "leagueName": "Championnat D1",
      "dayKey": "2026-11-28",
      "fetchedDayKey": "2026-12-12",
      "kickoffUtc": "2026-11-28T14:30:00.000Z",
      "homeTeam": "Missile",
      "awayTeam": "Vautour",
      "scoreHome": null,
      "scoreAway": null,
      "penalties": null,
      "decidedBy": null,
      "status": "STATUS_SCHEDULED",
      "rawStatus": "STATUS_SCHEDULED",
      "minute": null,
      "venue": null,
      "firstSeenAt": "2026-11-26T16:39:40.265Z",
      "lastSeenAt": "2026-11-28T02:19:22.609Z",
      "providerTeamIds": {
        "flashscore": {
          "home": "4nExu4X3",
          "away": "E7n1cgwO"
        }
      },
      "providerTeamIdentityEvidence": {
        "flashscore": {
          "schema": "ai-matchlab.exact-native-provider-team-identity-backfill.v1",
          "provider": "flashscore",
          "providerFixtureId": "roI0vskB",
          "providerCompetitionId": "QVYZb73U",
          "canonicalId": "cid_gab1_missile_vautour_20261128",
          "leagueSlug": "gab.1",
          "dayKey": "2026-11-28",
          "kickoffUtc": "2026-11-28T14:30:00.000Z",
          "discoveryHash": "3f8c1830353d00fdf688c1117d23c86ef1aae1212d20fcee001aa688808c4e5a",
          "observedAt": "2026-11-28T19:53:40.257Z",
          "exactProviderFixtureId": true,
          "exactSides": true,
          "canonicalTruthUnchanged": true
        }
      }
    },
    "played": {
      "canonicalId": "cid_gab1_missile_vautour_20261206",
      "matchId": "cid_gab1_missile_vautour_20261206",
      "matchKey": "cid_gab1_missile_vautour_20261206",
      "source": "flashscore",
      "sourceId": "roI0vskB",
      "sourceMatchId": "roI0vskB",
      "providerIds": {
        "flashscore": "roI0vskB"
      },
      "leagueSlug": "gab.1",
      "leagueName": "Championnat D1",
      "dayKey": "2026-12-06",
      "fetchedDayKey": "2026-12-06",
      "kickoffUtc": "2026-12-06T14:30:00.000Z",
      "homeTeam": "Missile",
      "awayTeam": "Vautour",
      "providerTeamIds": {
        "flashscore": {
          "home": "4nExu4X3",
          "away": "E7n1cgwO"
        }
      },
      "venue": null,
      "firstSeenAt": "2026-12-05T12:59:02.747Z",
      "lastSeenAt": "2026-12-06T17:40:45.131Z",
      "status": "FT",
      "statusType": "STATUS_FINAL",
      "rawStatus": "STATUS_FINAL",
      "minute": "FT",
      "scoreHome": 1,
      "scoreAway": 1
    },
    "final": {
      "schema": "ai-matchlab.verified-final-result.v1",
      "verifiedFinalTruth": true,
      "date": "2026-12-06",
      "dayKey": "2026-12-06",
      "matchId": "cid_gab1_missile_vautour_20261206",
      "leagueSlug": "gab.1",
      "leagueName": "Championnat D1",
      "country": "Gabon",
      "homeTeam": "Missile",
      "awayTeam": "Vautour",
      "homeScore": 1,
      "awayScore": 1,
      "scoreHome": 1,
      "scoreAway": 1,
      "finalScore": {
        "homeScore": 1,
        "awayScore": 1,
        "home": 1,
        "away": 1,
        "scoreKey": "1-1"
      },
      "scoreKey": "1-1",
      "kickoffUtc": "2026-12-06T14:30:00.000Z",
      "finalTruthVerdict": "verified_final_result",
      "verdict": "verified_final_result",
      "sourceCount": 1,
      "independentSourceCount": 1,
      "source": "flashscore_same_day_exact_team_match",
      "sources": [
        {
          "provider": "flashscore",
          "providerMatchId": "roI0vskB",
          "finished": true,
          "playedFinal": true,
          "nonPlayedTerminal": false,
          "statusCode": "3",
          "statusDetailCode": "3",
          "country": "Gabon",
          "leagueName": "Championnat D1",
          "leaguePath": "/football/gabon/championnat-d1/",
          "home": "Missile",
          "away": "Vautour",
          "scoreHome": 1,
          "scoreAway": 1,
          "kickoffUtc": "2026-12-06T14:30:00.000Z",
          "scoreKey": "1-1"
        }
      ],
      "verification": {
        "verdict": "verified_final_result",
        "finalTruthVerdict": "verified_final_result",
        "state": "verified_final_result",
        "method": "flashscore_same_day_exact_team_match",
        "sourceCount": 1,
        "independentSourceCount": 1,
        "generatedAt": "2026-12-06T17:09:40.166Z"
      },
      "settlement": {
        "finalTruthVerdict": "verified_final_result",
        "state": "verified_final_result"
      },
      "generatedAt": "2026-12-06T17:09:40.166Z"
    },
    "authorityKind": "ROUND_ONE_FIXTURE_DATE",
    "authorityUrls": [
      "https://afreeque.com/fr/football/competition/championnat-du-gabon/journee-1"
    ]
  }
];
export function hasGabonScheduledOccurrenceAuthority({native,prior,played,finalRows}){
  if(!Array.isArray(finalRows)||prior?.hasConflict===true||played?.hasConflict===true)return false;
  const matches=records.filter(r=>r.native===native&&r.prior.canonicalId===prior?.canonicalId&&r.played.canonicalId===played?.canonicalId);
  if(matches.length!==1)return false;
  const r=matches[0];
  if(!isDeepStrictEqual(prior,r.prior)||!isDeepStrictEqual(played,r.played))return false;
  if(finalRows.some(f=>(f.matchId||f.canonicalId)===prior.canonicalId))return false;
  const finals=finalRows.filter(f=>(f.matchId||f.canonicalId)===played.canonicalId||f.sources?.some(x=>x.provider==='flashscore'&&x.providerMatchId===native));
  return finals.length===1&&isDeepStrictEqual(finals[0],r.final);
}
