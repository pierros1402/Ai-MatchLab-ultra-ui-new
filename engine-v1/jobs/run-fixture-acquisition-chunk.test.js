import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import {
  mergeCanonicalFixtures,
  serializeFixture,
  shouldContinueCoverageRecovery,
  filterCoverageSupplement,
  coverageRegistryCompatible,
  planCoverageVerifiedBindings
} from "./run-fixture-acquisition-chunk.js";

test("explicit final evidence cannot be downgraded by a scheduled acquisition row", () => {
  const previous = {
    matchId: "fixture-1",
    status: "FT",
    rawStatus: "STATUS_FINAL",
    statusType: "STATUS_FINAL",
    minute: "FT",
    scoreHome: 2,
    scoreAway: 1
  };

  const incoming = {
    matchId: "fixture-1",
    status: "STATUS_SCHEDULED",
    rawStatus: "STATUS_SCHEDULED",
    minute: null,
    scoreHome: 0,
    scoreAway: 0
  };

  const [merged] = mergeCanonicalFixtures([previous], [incoming]);

  assert.equal(merged.status, "FT");
  assert.equal(merged.rawStatus, "STATUS_FINAL");
  assert.equal(merged.statusType, "STATUS_FINAL");
  assert.equal(merged.minute, "FT");
  assert.equal(merged.scoreHome, 2);
  assert.equal(merged.scoreAway, 1);
});

test("explicit final metadata repairs a mixed scheduled-final canonical row", () => {
  const previous = {
    matchId: "fixture-2",
    status: "STATUS_SCHEDULED",
    rawStatus: "STATUS_SCHEDULED",
    statusType: "STATUS_FINAL",
    minute: "FT",
    scoreHome: 0,
    scoreAway: 0
  };

  const incoming = {
    matchId: "fixture-2",
    status: "STATUS_SCHEDULED",
    rawStatus: "STATUS_SCHEDULED"
  };

  const [merged] = mergeCanonicalFixtures([previous], [incoming]);

  assert.equal(merged.status, "FT");
  assert.equal(merged.rawStatus, "STATUS_FINAL");
  assert.equal(merged.statusType, "STATUS_FINAL");
  assert.equal(merged.minute, "FT");
});

test("authoritative incoming final evidence upgrades a scheduled row", () => {
  const previous = {
    matchId: "fixture-3",
    status: "STATUS_SCHEDULED",
    rawStatus: "STATUS_SCHEDULED",
    scoreHome: null,
    scoreAway: null
  };

  const incoming = {
    matchId: "fixture-3",
    status: "FT",
    rawStatus: "STATUS_FINAL",
    statusType: "STATUS_FINAL",
    minute: "FT",
    scoreHome: 3,
    scoreAway: 0
  };

  const [merged] = mergeCanonicalFixtures([previous], [incoming]);

  assert.equal(merged.status, "FT");
  assert.equal(merged.rawStatus, "STATUS_FINAL");
  assert.equal(merged.scoreHome, 3);
  assert.equal(merged.scoreAway, 0);
});
test("serialized supplemental fixture preserves ESPN provider league slug", () => {
  const row = serializeFixture(
    {
      canonicalId: "cid_test",
      matchId: "401896232",
      source: "espn",
      sourceId: "401896232",
      sourceMatchId: "401896232",
      providerLeagueSlug: "uefa.europa.conf_qual",
      leagueSlug: "uefa.europa.conf",
      leagueName: "UEFA Conference League",
      kickoffUtc: "2026-07-23T16:30:00.000Z",
      homeTeam: "Rigas Futbola Skola",
      awayTeam: "Vestri",
      scoreHome: null,
      scoreAway: null,
      status: "PRE",
      rawStatus: "STATUS_SCHEDULED"
    },
    "espn_all_scoreboard",
    "2026-07-23"
  );

  assert.equal(row.providerLeagueSlug, "uefa.europa.conf_qual");
  assert.equal(row.leagueSlug, "uefa.europa.conf");
});


test(
  "canonical acquisition write applies identity membership suppression after dedupe",
  () => {
    const source =
      fs.readFileSync(
        new URL(
          "./run-fixture-acquisition-chunk.js",
          import.meta.url
        ),
        "utf8"
      );

    const start =
      source.indexOf(
        "function writeCanonicalLeague("
      );

    const end =
      source.indexOf(
        "const EXPLICIT_FINAL_STATUS_TOKENS",
        start
      );

    assert.ok(start >= 0);
    assert.ok(end > start);

    const body = source.slice(start, end);

    const dedupeAt =
      body.indexOf(
        "dedupeLeagueDayFixtures("
      );

    const membershipAt =
      body.indexOf(
        "applyProductionIdentityMembershipGate("
      );

    const filterAt =
      body.indexOf(
        "const membershipFilteredRows ="
      );

    const persistAt =
      body.indexOf(
        "const cleanFixtures = membershipFilteredRows"
      );

    assert.ok(dedupeAt >= 0);
    assert.ok(membershipAt > dedupeAt);
    assert.ok(filterAt > membershipAt);
    assert.ok(persistAt > filterAt);

    assert.match(
      body,
      /suppressedWithoutRetainedTarget/
    );

    assert.match(
      body,
      /canonical_acquisition_suppressed_without_retained_target/
    );

    assert.doesNotMatch(
      body,
      /const cleanFixtures = membershipGate\.rows/
    );
  }
);

test("ESPN native team evidence survives serialization and missing refresh, but conflicting evidence is quarantined", async () => {
  const {normalizeFixture} = await import("../core/normalize.js");
  const event = {id:"123456",date:"2026-11-25T18:00Z",competitions:[{competitors:[
    {homeAway:"home",team:{id:"101",displayName:"Home"}},
    {homeAway:"away",team:{id:"202",displayName:"Away"}}
  ],status:{type:{name:"STATUS_SCHEDULED"}}}]};
  const normalized = normalizeFixture(event,"ksa.1");
  assert.deepEqual(normalized.providerTeamIds,{espn:{home:"101",away:"202"}});
  const serialized = serializeFixture({...normalized,dayKey:null},"espn","2026-11-25");
  assert.deepEqual(serialized.providerTeamIds,normalized.providerTeamIds);
  const {providerTeamIds,...missing} = serialized;
  assert.deepEqual(mergeCanonicalFixtures([serialized],[missing])[0].providerTeamIds,providerTeamIds);
  const conflict = {...serialized,providerTeamIds:{espn:{home:"303",away:"202"}}};
  const [quarantined] = mergeCanonicalFixtures([serialized],[conflict]);
  assert.equal(quarantined.providerTeamIdentityConflict,true);
  assert.equal(quarantined.providerTeamIds,undefined);
  assert.equal(mergeCanonicalFixtures([quarantined],[serialized])[0].providerTeamIds,undefined);
  event.competitions[0].competitors[1].team.id = "101";
  assert.equal(normalizeFixture(event,"ksa.1").providerTeamIds,undefined);
});

test("serialization cannot resurrect quarantined provider team IDs", () => {
  const row=serializeFixture({canonicalId:"cid_test",matchId:"123",source:"espn",sourceId:"123",leagueSlug:"ksa.1",homeTeam:"Home",awayTeam:"Away",providerTeamIdentityConflict:true,providerTeamIds:{espn:{home:"101",away:"202"}}},"espn","2026-11-25");
  assert.equal(row.providerTeamIdentityConflict,true);
  assert.equal(row.providerTeamIds,undefined);
});

test("Flashscore native team IDs survive normalization, serialization and refresh", async () => {
  const { getFixtureAdapters } = await import("../adapters/registry.js");
  const adapter = getFixtureAdapters().find(a => a.id === "flashscore");
  const normalized = adapter.normalize({
    matchId: "FS123456", home: "Home", away: "Away",
    homeProviderTeamId: "FSHOME", awayProviderTeamId: "FSAWAY",
    kickoffUtc: "2026-11-28T15:00Z", country: "England", leagueName: "Premier League",
    leaguePath: "/football/england/premier-league/"
  }, "eng.1");
  assert.ok(normalized);
  const serialized = serializeFixture({ ...normalized, dayKey: null }, "flashscore", "2026-11-28");
  assert.deepEqual(serialized.providerTeamIds, { flashscore: { home: "FSHOME", away: "FSAWAY" } });
  const { providerTeamIds, ...missing } = serialized;
  assert.deepEqual(mergeCanonicalFixtures([serialized], [missing])[0].providerTeamIds, providerTeamIds);
  const conflicting = { ...serialized, providerTeamIds: { flashscore: { home: "OTHER", away: "FSAWAY" } } };
  const [quarantined] = mergeCanonicalFixtures([serialized], [conflicting]);
  assert.equal(quarantined.providerTeamIdentityConflict, true);
  assert.equal(quarantined.providerTeamIds, undefined);
  assert.equal(mergeCanonicalFixtures([quarantined], [serialized])[0].providerTeamIds, undefined);
});

test("an ESPN refresh preserves an independently verified Flashscore fixture binding", () => {
  const previous = {
    canonicalId: "cid_binding_refresh", matchId: "cid_binding_refresh",
    source: "espn", sourceId: "123", sourceMatchId: "123",
    providerIds: { espn: "123", flashscore: "nativeFS" },
    providerTeamIds: { espn: { home: "101", away: "202" },
      flashscore: { home: "nativeH1", away: "nativeA1" } },
    providerIdentityLink: { schema: "ai-matchlab.verified-provider-identity-link.v1" },
    status: "FT", scoreHome: 2, scoreAway: 1
  };
  const refresh = { ...previous, providerIds: { espn: "123" },
    providerTeamIds: { espn: { home: "101", away: "202" } } };
  delete refresh.providerIdentityLink;
  const [merged] = mergeCanonicalFixtures([previous], [refresh]);
  assert.deepEqual(merged.providerIds, previous.providerIds);
  assert.deepEqual(merged.providerTeamIds, previous.providerTeamIds);
  assert.deepEqual(merged.providerIdentityLink, previous.providerIdentityLink);
  assert.equal(merged.scoreHome, 2);
});



test("coverage fallback uses persisted deficit rather than raw provider count", () => {
  assert.equal(shouldContinueCoverageRecovery({targetCount:5,canonicalCount:2,acceptedTargetRows:2}),true);
  assert.equal(shouldContinueCoverageRecovery({targetCount:5,canonicalCount:5,acceptedTargetRows:3}),false);
  assert.equal(shouldContinueCoverageRecovery({targetCount:5,canonicalCount:1,acceptedTargetRows:0}),true);
});
test("coverage supplement cannot overwrite exact existing provider identity or canonical identity", () => {
  const existing = [{canonicalId:"cid_eng1_home_away_20261203",matchId:"cid_eng1_home_away_20261203",dayKey:"2026-12-03",leagueSlug:"eng.1",source:"espn",sourceId:"123",homeTeam:"Home",awayTeam:"Away",kickoffUtc:"2026-12-03T18:00Z",status:"FT",scoreHome:2,scoreAway:1}];
  const candidates = [{...existing[0],status:"PRE",scoreHome:null,scoreAway:null},
    {...existing[0],canonicalId:"cid_eng1_homevariant_away_20261203",matchId:"cid_eng1_homevariant_away_20261203",scoreHome:9},
    {canonicalId:"cid_eng1_arsenal_chelsea_20261203",matchId:"cid_eng1_arsenal_chelsea_20261203",dayKey:"2026-12-03",leagueSlug:"eng.1",source:"flashscore",sourceId:"abc",homeTeam:"Arsenal",awayTeam:"Chelsea",kickoffUtc:"2026-12-03T20:00Z",status:"PRE"}];
  const result=filterCoverageSupplement(existing,candidates,{slug:"eng.1"});
  assert.deepEqual(result.additions,[candidates[2]]);
  assert.equal(result.quarantined,2);
  assert.equal(existing[0].scoreHome,2);
});

test("coverage supplement quarantines ambiguous cross-provider name-subset collision", () => {
  const existing = [{canonicalId:"cid_eng1_home_away_20261203",matchId:"cid_eng1_home_away_20261203",dayKey:"2026-12-03",leagueSlug:"eng.1",source:"espn",sourceId:"123",homeTeam:"Home",awayTeam:"Away",kickoffUtc:"2026-12-03T18:00Z",status:"FT",scoreHome:2,scoreAway:1}];
  const candidate = {canonicalId:"cid_eng1_otherhome_otheraway_20261203",matchId:"cid_eng1_otherhome_otheraway_20261203",dayKey:"2026-12-03",leagueSlug:"eng.1",source:"flashscore",sourceId:"abc",homeTeam:"Other Home",awayTeam:"Other Away",kickoffUtc:"2026-12-03T20:00Z",status:"PRE"};
  const result=filterCoverageSupplement(existing,[candidate],{slug:"eng.1"});
  assert.deepEqual(result.additions,[]);
  assert.equal(result.quarantined,1);
  assert.equal(existing[0].scoreHome,2);
});

test("recovery candidate serialization performs no registry write", () => {
  const dayKey="2099-12-31";
  const file=new URL("../../data/canonical-registry/"+dayKey+".json",import.meta.url);
  const before=fs.existsSync(file)?fs.readFileSync(file):null;
  const row=serializeFixture({canonicalId:"cid_registry_recovery_test",dayKey,leagueSlug:"eng.1",source:"flashscore",sourceId:"test123",homeTeam:"Home",awayTeam:"Away"},"flashscore",dayKey,{register:false});
  assert.equal(row.providerIds.flashscore,"test123");
  assert.deepEqual(fs.existsSync(file)?fs.readFileSync(file):null,before);
});
test("coverage registry guard rejects provider overwrite and cross-canonical ownership", () => {
  const row={canonicalId:"a",source:"flashscore",sourceId:"id1",dayKey:"2026-12-04",leagueSlug:"eng.1"};
  const existing={canonicalId:"a",dayKey:row.dayKey,leagueSlug:row.leagueSlug,providers:{espn:"other"}};
  assert.equal(coverageRegistryCompatible(row,[existing]),true);
  assert.equal(coverageRegistryCompatible(row,[{...existing,providers:{flashscore:"id1"}}]),true);
  assert.equal(coverageRegistryCompatible(row,[{...existing,providers:{flashscore:"id2"}}]),false);
  assert.equal(coverageRegistryCompatible(row,[{...existing,canonicalId:"b",providers:{flashscore:"id1"}}]),false);
  assert.equal(coverageRegistryCompatible(row,[{...existing,leagueSlug:"eng.2"}]),false);
});
test("coverage recovery does not stop at count parity with missing exact provider ids", () => {
  assert.equal(shouldContinueCoverageRecovery({targetCount:3,canonicalCount:3,acceptedTargetRows:1,missingFlashscoreIds:["missing"]}),true);
});

test("recovery registry parser rejects corrupt, malformed and wrong-day entries", async () => {
  const {parseRecoveryRegistry}=await import("../storage/canonical-match-registry.js");
  const dayKey="2026-12-04";
  const entry={canonicalId:"a",dayKey,leagueSlug:"eng.1",providers:{flashscore:"id1"}};
  assert.deepEqual(parseRecoveryRegistry(JSON.stringify({a:entry}),dayKey),{a:entry});
  assert.deepEqual(parseRecoveryRegistry("{}",dayKey),{});
  for (const input of ["{","null","[]",JSON.stringify({a:{...entry,dayKey:"2026-12-03"}}),JSON.stringify({b:entry}),JSON.stringify({a:{...entry,providers:[]}}),JSON.stringify({a:{...entry,providers:{flashscore:123}}})]) {
    assert.throws(()=>parseRecoveryRegistry(input,dayKey));
  }
});

 test("coverage registry validates supplemental provider ownership",()=>{
 const row={canonicalId:"a",source:"espn",sourceId:"123",dayKey:"2026-12-04",leagueSlug:"eng.1",providerIds:{espn:"123",flashscore:"FS123456"}};
 assert.equal(coverageRegistryCompatible(row,[{canonicalId:"b",dayKey:row.dayKey,leagueSlug:row.leagueSlug,providers:{flashscore:"FS123456"}}]),false);
 assert.equal(coverageRegistryCompatible({...row,providerIds:{espn:"999"}},[]),false);
 assert.equal(coverageRegistryCompatible(row,[]),true);
 });
 test("verified coverage enrichment preserves canonical truth and rejects ambiguity",()=>{
 const dayKey="2026-12-04",slug="eng.1",kickoffUtc=dayKey+"T18:00:00Z";
 const row={canonicalId:"cid_test",source:"espn",sourceId:"123",providerIds:{espn:"123"},dayKey,leagueSlug:slug,kickoffUtc,homeTeam:"Home",awayTeam:"Away",status:"FT",scoreHome:2,scoreAway:1};
 const candidate={canonicalId:"cid_other",source:"flashscore",sourceId:"FS123456",providerIds:{flashscore:"FS123456"},providerTeamIds:{flashscore:{home:"HOME1234",away:"AWAY1234"}},dayKey,leagueSlug:slug,kickoffUtc,homeTeam:"H",awayTeam:"A",status:"PRE"};
 const side=(native,canonicalTeam)=>({providerTeamId:native,canonicalTeam,canonicalIds:["cid_seed1","cid_seed2"],days:["2026-11-01","2026-11-02"],providerMatchIds:["seed0001","seed0002"]});
 const linker=()=>({schema:"ai-matchlab.verified-provider-identity-link.v1",canonicalIdentityUnchanged:true,canonicalId:row.canonicalId,providerMatchId:candidate.sourceId,espnMatchId:"123",leagueSlug:slug,kickoffUtc,sides:{home:side("HOME1234","Home"),away:side("AWAY1234","Away")}});
 const args={dayRows:[row],candidates:[candidate],entries:[],dayKey,slug,requiredIds:[candidate.sourceId],linker,sourceSha:"a".repeat(40),observedAt:dayKey+"T17:00:00Z"};
 const plan=planCoverageVerifiedBindings(args);
 assert.equal(plan.changes.length,1);assert(plan.held.has(candidate.sourceId));
 const next=plan.replacements.get(row.canonicalId);assert.equal(next.scoreHome,2);assert.equal(next.status,"FT");assert.equal(next.source,"espn");assert.equal(next.providerIds.flashscore,candidate.sourceId);assert.equal(row.providerIds.flashscore,undefined);
 assert.equal(planCoverageVerifiedBindings({...args,candidates:[candidate,candidate]}).changes.length,0);
 assert.equal(planCoverageVerifiedBindings({...args,entries:[{canonicalId:"b",dayKey,leagueSlug:slug,providers:{flashscore:candidate.sourceId}}]}).changes.length,0);
 assert.equal(planCoverageVerifiedBindings({...args,dayRows:[next]}).changes.length,0);
 });

 test("strict recovery binding extraction accepts legacy primary source fields but rejects contradictory IDs",async()=>{
 const {recoveryProviderBindings}=await import("../storage/canonical-match-registry.js");
 const row={source:"espn",sourceId:"123",sourceMatchId:"123",providerIds:{flashscore:"FS123456"}};
 assert.deepEqual(Object.fromEntries(recoveryProviderBindings(row)),{espn:"123",flashscore:"FS123456"});
 assert.equal(recoveryProviderBindings({...row,providerIds:{espn:"999",flashscore:"FS123456"}}),null);
 assert.equal(recoveryProviderBindings({...row,sourceMatchId:"999"}),null);
 assert.equal(recoveryProviderBindings({...row,sources:{espn:{sourceId:"999"}}}),null);
 });
