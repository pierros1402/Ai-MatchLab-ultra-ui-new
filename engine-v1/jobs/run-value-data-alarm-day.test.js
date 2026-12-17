import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runValueDataAlarmDay, createFixtureDayAcquisitionCaller } from "./run-value-data-alarm-day.js";
test("catch-up research rejects invalid or unbounded league limits before work", async () => {
  for (const maxResearchLeagues of [0, -1, 13, 1.5, NaN]) {
    await assert.rejects(runValueDataAlarmDay("2099-10-04", { maxResearchLeagues }), /invalid_research_league_limit/);
  }
});
test("team research is consumed in the same cycle but raw findings cannot close an incident", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aiml-team-cycle-"));
  const day = "2099-10-04", nowMs = Date.parse(`${day}T08:00Z`);
  const fixture = { canonicalId: "cid_team_cycle", leagueSlug: "egy.2", homeTeam: "A", awayTeam: "B",
    kickoffUtc: `${day}T14:00Z`, providerIds: { flashscore: "match001" } };
  const candidateFile = path.join(root, day, "egy.2.team-native01.egy.2.results.research.json");
  let produced = 0, researched = 0;
  const dependencies = { queueRoot: root, fixtures: () => [fixture], assessments: () => [], standings: () => ({ ok: false }),
    supplement: () => {
      produced++;
      if (produced === 2) assert.ok(fs.existsSync(candidateFile), "second production pass must see persisted research");
      return { assessmentRowsWritten: 0, unavailableEvidence: [{ canonicalId: fixture.canonicalId, homeSample: 1, awaySample: 6 }] };
    }, primarySearch: async () => ({ ok: true }), search: async () => ({ status: "NO_SOURCE" }),
    resultsSearch: async () => ({ rows: [], upcomingAnchors: [{ leagueSlug: "egy.2", providerMatchId: "match001",
      kickoffUtc: fixture.kickoffUtc, home: "A", away: "B", homeProviderTeamId: "native01", homeProviderTeamSlug: "team-a" }] }),
    teamHistorySearch: async () => {
      researched++;
      return { status: "TEAM_RESULTS_AWAIT_CANONICAL_FINAL_VALIDATION", documents: [{ leagueSlug: "egy.2", rows: [{ providerMatchId: "result01" }] }] };
    } };
  try {
    const result = await runValueDataAlarmDay(day, { write: true, research: true, nowMs, lookAheadDays: 0, dependencies });
    assert.equal(produced, 2);
    assert.equal(researched, 1, "consumption must not recursively perform another acquisition");
    assert.equal(result.report.postResearchReevaluation, true);
    assert.equal(result.report.futureOpen, 1);
    assert.notEqual(result.queue.incidents[fixture.canonicalId].status, "RESOLVED");
    assert.equal(result.report.days[0].joined, 0);
    assert.equal(result.report.teamHistoryResearch[0].attempts.length, 1);
    assert.ok(result.queue.teamHistoryAttempts["egy.2|native01"]);
  } finally {
    assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(root, { recursive: true });
  }
});

test("league-only research also rechecks persisted inputs in the same cycle", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aiml-league-cycle-"));
  const day = "2099-10-04", fixture = { canonicalId: "cid_league_cycle", leagueSlug: "egy.2", homeTeam: "A", awayTeam: "B", kickoffUtc: `${day}T14:00Z` };
  let productions = 0;
  try {
    const result = await runValueDataAlarmDay(day, { write: true, research: true, nowMs: Date.parse(`${day}T08:00Z`), lookAheadDays: 0,
      dependencies: { queueRoot: root, fixtures: () => [fixture], assessments: () => [], standings: () => ({ ok: false }),
        primarySearch: async () => ({ ok: true }), search: async () => ({ status: "NO_SOURCE" }),
        resultsSearch: async () => ({ rows: [{ providerMatchId: "result01" }], upcomingAnchors: [] }),
        supplement: () => { productions++; return { assessmentRowsWritten: 0 }; } } });
    assert.equal(productions, 2);
    assert.equal(result.report.postResearchReevaluation, true);
    assert.equal(result.report.futureOpen, 1, "raw league rows are not an assessment");
    assert.deepEqual(result.report.teamHistoryResearch, []);
  } finally {
    assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(root, { recursive: true });
  }
});

test("alarm scans previous-day readiness for the next week, persists before research, and retains failures across days", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aiml-alarm-test-"));
  const id = "cid_alarm_future_20991004";
  const fixtures = day => day === "2099-10-04" ? [{ canonicalId: id, leagueSlug: "egy.2", homeTeam: "A", awayTeam: "B", kickoffUtc: "2099-10-04T10:00Z" }] : [];
  let calls = 0;
  const dependencies = { queueRoot: root, fixtures, assessments: () => [], standings: () => ({ ok: false, validation: { issues: ["TEAM_COUNT_AUTHORITY_MISSING"] } }),
    resultsSearch: async () => ({ status: "RESULTS_AWAIT_IDENTITY_VALIDATION", rows: [{ providerMatchId: "abcdefgh" }] }),
    supplement: () => ({ assessmentRowsWritten: 0 }), primarySearch: async options => { assert.deepEqual(options.leagues, ["egy.2"]); return { ok: false, error: "primary_unavailable" }; }, search: async () => {
      calls++;
      const queue = JSON.parse(fs.readFileSync(path.join(root, "queue.json")));
      assert.ok(queue.incidents[id], "alarm must exist before the source search starts");
      throw new Error("provider_unavailable");
    } };
  try {
    const options = { dependencies, nowMs: Date.parse("2099-10-01T08:00Z") };
    const dry = await runValueDataAlarmDay("2099-10-01", options);
    assert.equal(dry.report.days.length, 8);
    assert.equal(dry.report.futureOpen, 1);
    assert.equal(dry.report.readinessComplete, false);
    assert.equal(fs.readdirSync(root).length, 0);
    const applied = await runValueDataAlarmDay("2099-10-01", { ...options, write: true, research: true });
    assert.equal(calls, 1);
    assert.equal(applied.queue.incidents[id].status, "DATA_SEARCH_REQUIRED");
    assert.equal(Object.values(applied.queue.research)[0].result.status, "SOURCE_SEARCH_FAILED");
    assert.equal(Object.values(applied.queue.research)[0].result.primarySource.error, "primary_unavailable");
    assert.equal(Object.values(applied.queue.research)[0].result.recentResults.rows, 1);
    assert.equal(applied.report.generatedAt, new Date(options.nowMs).toISOString());
    assert.ok(fs.existsSync(path.join(root, "2099-10-01", "egy.2.results.research.json")));
    await runValueDataAlarmDay("2099-10-01", { ...options, write: true, research: true });
    assert.equal(calls, 1, "backoff must prevent repeated source requests on every five-minute tick");
    const rollover = await runValueDataAlarmDay("2099-10-10", { ...options, write: true, research: true, nowMs: Date.parse("2099-10-10T08:00Z") });
    assert.ok(rollover.queue.incidents[id], "the next day cannot erase an unresolved old fixture");
    assert.equal(rollover.queue.incidents[id].status, "HISTORICAL_GAP_OPEN");
    const generated = { ...dependencies, supplement: () => ({ assessmentRowsWritten: 1 }), exportOdds: async () => ({ ok: true, changed: true }),
      persistedOdds: () => ({ matches: [{ canonicalId: id, dayKey: "2099-10-04", aiAssessment: { markets: { OU25: { probs: { over: 0.64 } } } } }] }) };
    const restored = await runValueDataAlarmDay("2099-10-01", { ...options, dependencies: generated, write: true });
    assert.equal(restored.queue.incidents[id].status, "RESOLVED");
    assert.deepEqual(restored.report.oddsWrittenDays, ["2099-10-04"]);
    assert.equal(restored.report.days.find(row => row.day === "2099-10-04").joined, 1);
    assert.equal(restored.report.days.find(row => row.day === "2099-10-04").joinedBefore, 0);
    const unpersisted = { ...generated, persistedOdds: () => ({ matches: [] }) };
    const notUsed = await runValueDataAlarmDay("2099-10-01", { ...options, dependencies: unpersisted, write: true });
    assert.notEqual(notUsed.queue.incidents[id].status, "RESOLVED", "producer success cannot close an incident when the persisted input is still missing");
    const broken = await runValueDataAlarmDay("2099-10-01", { ...options, write: true,
      dependencies: { ...dependencies, supplement: () => { throw new Error("producer_broken"); } } });
    assert.equal(broken.report.acquisitionErrors[0].error, "producer_broken");
    const durable = JSON.parse(fs.readFileSync(path.join(root, "queue.json")));
    assert.equal(durable.incidents[id].lastProductionError.error, "producer_broken");
    assert.notEqual(durable.incidents[id].status, "RESOLVED");
  } finally {
    assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(root, { recursive: true });
  }
});

test('an existing model assessment cannot hide a known recent-history gap',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aiml-known-history-gap-'));
 const day='2099-10-04',nowMs=Date.parse(day+'T08:00Z');
 const fixture={canonicalId:'cid_known_history_gap',leagueSlug:'eng.1',homeTeam:'H',awayTeam:'A',kickoffUtc:day+'T18:00Z'};
 let missing=true;
 const dependencies={queueRoot:root,fixtures:()=>[fixture],standings:()=>({ok:false}),
  assessments:()=>[{...fixture,aiAssessment:{markets:{OU25:{probs:{over:.8}}}}}],
  valueCoverage:()=>({rows:[{matchId:fixture.canonicalId,nullReason:missing?'minimum_recent_sample':null,minimumSample:{homeRawSample:1,awayRawSample:6}}]})};
 try{
  const bad=await runValueDataAlarmDay(day,{write:true,lookAheadDays:0,nowMs,dependencies});
  assert.equal(bad.report.futureOpen,1);assert.deepEqual(bad.queue.incidents[fixture.canonicalId].requiredInputs,['model_assessment','recent_team_history']);
  missing=false;const good=await runValueDataAlarmDay(day,{write:true,lookAheadDays:0,nowMs:nowMs+1000,dependencies});
  assert.equal(good.queue.incidents[fixture.canonicalId].status,'RESOLVED');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test("expired research budget preserves unresolved work for the next automatic cycle",async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"alarm-budget-"));
 let calls=0;
 try{
 const {report}=await runValueDataAlarmDay("2099-10-04",{write:true,research:true,researchBudgetMs:0,lookAheadDays:0,nowMs:Date.parse("2099-10-04T08:00Z"),dependencies:{
 queueRoot:root,fixtures:()=>[{canonicalId:"cid_budget",leagueSlug:"eng.1",homeTeam:"A",awayTeam:"B",kickoffUtc:"2099-10-04T14:00Z"}],
 assessments:()=>[],standings:()=>({ok:false}),supplement:()=>({assessmentRowsWritten:0,unavailableEvidence:[]}),
  primarySearch:async()=>{calls++;return {ok:true};},search:async()=>{calls++;return {status:"NO_SOURCE"};},resultsSearch:async()=>{calls++;return {rows:[]};}}});
 assert.equal(calls,0);assert.equal(report.attemptedResearchTasks.length,0);assert.ok(report.deferredResearchTasks.length>0);assert.ok(report.openIncidents>0);
 }finally{fs.rmSync(root,{recursive:true});}
});

test('capacity-deferred groups remain visible even when the selected cycle has no budget',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'alarm-capacity-backlog-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const day='2099-10-04',nowMs=Date.parse(day+'T08:00Z');
 const fixtures=Array.from({length:5},(_,i)=>({canonicalId:`cid_backlog_${i}`,leagueSlug:`backlog.${i}`,homeTeam:'A',awayTeam:'B',kickoffUtc:day+'T14:00Z'}));
 const {report}=await runValueDataAlarmDay(day,{write:true,research:true,maxResearchLeagues:2,researchBudgetMs:0,lookAheadDays:0,nowMs,dependencies:{queueRoot:root,fixtures:()=>fixtures,assessments:()=>[],standings:()=>({ok:false}),supplement:()=>({assessmentRowsWritten:0}),primarySearch:async()=>{throw Error('must not acquire');}}});
 assert.equal(report.researchBacklog.dueGroups,5);assert.equal(report.researchBacklog.selectedGroups,2);
 assert.equal(report.researchBacklog.deferredByCapacity.length,3);assert.equal(report.researchBacklog.deferredByBudget.length,2);
 assert.equal(report.deferredResearchTasks.length,5);assert.equal(report.futureOpen,5);
});

test('source-policy recovery runs after native profile persistence and cannot close an unconsumed assessment',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'alarm-source-policy-cycle-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const day='2099-10-04',nowMs=Date.parse(day+'T08:00Z'),fixture={canonicalId:'cid_policy_future',leagueSlug:'egy.2',homeTeam:'A',awayTeam:'B',kickoffUtc:day+'T14:00Z',providerIds:{flashscore:'future01'}};
 let recoveryCalls=0;
 const {report,queue}=await runValueDataAlarmDay(day,{write:true,research:true,verifiedHistoryPolicy:'exact-native-future-team-v1',lookAheadDays:0,nowMs,dependencies:{
  queueRoot:root,fixtures:()=>[fixture],assessments:()=>[],standings:()=>({ok:false}),supplement:()=>({assessmentRowsWritten:0,unavailableEvidence:[{canonicalId:fixture.canonicalId,homeSample:1,awaySample:6}]}),
  primarySearch:async()=>({ok:true}),search:async()=>({status:'NO_SOURCE'}),
  resultsSearch:async()=>({rows:[],upcomingAnchors:[{leagueSlug:'egy.2',providerMatchId:'future01',kickoffUtc:fixture.kickoffUtc,home:'A',away:'B',homeProviderTeamId:'native01',homeProviderTeamSlug:'team-a'}]}),
  teamHistorySearch:async()=>({status:'TEAM_RESULTS_AWAIT_CANONICAL_FINAL_VALIDATION',documents:[{leagueSlug:'egy.2',rows:[{providerMatchId:'past0001'}]}]}),
  verifiedHistoryRecovery:async(_day,bindings)=>{recoveryCalls++;assert.equal(bindings[0].target.nativeAnchor.providerMatchId,'future01');assert.ok(fs.existsSync(path.join(root,day,'egy.2.team-native01.egy.2.results.research.json')));return {appliedMatches:0,writePaths:[],fullCoverageCertified:false};}
 }});
 assert.equal(recoveryCalls,1);assert.equal(report.postResearchReevaluation,true);assert.equal(report.verifiedHistoryRecovery.appliedMatches,0);
 assert.equal(report.futureOpen,1);assert.notEqual(queue.incidents[fixture.canonicalId].status,'RESOLVED');
});


test('prospective raw history deficit opens an incident without a Value coverage artifact',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'alarm-prospective-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const day='2099-10-04',nowMs=Date.parse(day+'T08:00Z');
 const fixture={canonicalId:'cid_prospective_history',leagueSlug:'eng.1',homeTeam:'H',awayTeam:'A',kickoffUtc:day+'T18:00Z'};
 const dependencies={queueRoot:root,fixtures:()=>[fixture],standings:()=>({ok:true}),
  assessments:()=>[{...fixture,aiAssessment:{markets:{OU25:{probs:{over:.8}}}}}],valueCoverage:()=>null,
  recentSampleDiagnosis:async()=>({ok:false,homeRawSample:1,awayRawSample:5,minRequiredRecentMatches:3})};
 const first=await runValueDataAlarmDay(day,{write:true,lookAheadDays:0,nowMs,dependencies});
 assert.equal(first.report.futureOpen,1);
 assert.equal(first.queue.incidents[fixture.canonicalId].modelInputDiagnosis.homeSample,1);
 assert.equal(first.queue.incidents[fixture.canonicalId].modelInputDiagnosis.awaySample,5);
 const disk=JSON.parse(fs.readFileSync(path.join(root,'queue.json')));
 assert.notEqual(disk.incidents[fixture.canonicalId].status,'RESOLVED');
 const second=await runValueDataAlarmDay(day,{write:true,lookAheadDays:0,nowMs:nowMs+1000,dependencies:{...dependencies,recentSampleDiagnosis:async()=>({ok:true})}});
 assert.equal(second.queue.incidents[fixture.canonicalId].status,'RESOLVED');
});

test('prospective diagnostic failure holds even an assessment join and skips historical fixtures',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'alarm-prospective-hold-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const day='2099-10-04',nowMs=Date.parse(day+'T08:00Z');
 const fixtures=[{canonicalId:'cid_future_hold',leagueSlug:'eng.1',homeTeam:'H',awayTeam:'A',kickoffUtc:day+'T18:00Z'},
 {canonicalId:'cid_past_skip',leagueSlug:'eng.1',homeTeam:'B',awayTeam:'C',kickoffUtc:day+'T06:00Z'}];
 const calls=[];
 const result=await runValueDataAlarmDay(day,{write:true,lookAheadDays:0,nowMs,dependencies:{
 queueRoot:root,fixtures:()=>fixtures,standings:()=>({ok:true}),valueCoverage:()=>null,
 assessments:()=>fixtures.map(f=>({...f,aiAssessment:{markets:{OU25:{probs:{over:.8}}}}})),
 recentSampleDiagnosis:async f=>{calls.push(f.canonicalId);throw Error('FOUNDATION_UNAVAILABLE');}}});
 assert.deepEqual(calls,['cid_future_hold']);
 assert.equal(result.report.futureOpen,1);
 assert.equal(result.report.acquisitionErrors[0].stage,'prospective_history_diagnosis');
 assert.notEqual(result.queue.incidents.cid_future_hold.status,'RESOLVED');
 assert.equal(result.report.frozenPredictionsRegenerated,false);
});


test('post-research reevaluation refreshes history indexes before checking recovered inputs',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'alarm-index-refresh-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const day='2099-10-04',nowMs=Date.parse(day+'T08:00Z');
 const fixture={canonicalId:'cid_index_refresh',leagueSlug:'eng.1',homeTeam:'H',awayTeam:'A',kickoffUtc:day+'T18:00Z'};
 let invalidations=0,acquired=false;
 const observed=[];
 const result=await runValueDataAlarmDay(day,{write:true,research:true,lookAheadDays:0,nowMs,dependencies:{
  queueRoot:root,fixtures:()=>[fixture],standings:()=>({ok:true}),valueCoverage:()=>null,
  assessments:()=>[{...fixture,aiAssessment:{markets:{OU25:{probs:{over:.8}}}}}],
  invalidateHistoryIndexes:()=>{invalidations++;},
  recentSampleDiagnosis:async()=>{observed.push({invalidations,acquired});return {ok:acquired&&invalidations===2,homeRawSample:acquired?4:1,awayRawSample:5};},
  supplement:()=>({assessmentRowsWritten:0}),
  primarySearch:async()=>({ok:true}),search:async()=>({status:'NO_SOURCE'}),
  resultsSearch:async()=>{acquired=true;return {rows:[{providerMatchId:'past0001'}]};}
 }});
 assert.deepEqual(observed,[{invalidations:1,acquired:false},{invalidations:2,acquired:true}]);
 assert.equal(result.report.postResearchReevaluation,true);
 assert.equal(result.queue.incidents[fixture.canonicalId].status,'RESOLVED');
 assert.equal(result.report.frozenPredictionsRegenerated,false);
});

test("missing canonical day obligations survive rollover and require actual canonical rows",async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"aiml-alarm-discovery-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const firstDay="2099-10-04",nextDay="2099-10-05";
  const fixture={canonicalId:"cid_discovered",leagueSlug:"eng.1",homeTeam:"H",awayTeam:"A",kickoffUtc:firstDay+"T18:00Z"};
  let recovered=false;
  const dependencies={queueRoot:root,fixtures:day=>recovered&&day===firstDay?[fixture]:[],
    standings:()=>({ok:true}),assessments:()=>[],valueCoverage:()=>null,
    supplement:()=>({assessmentRowsWritten:0})};
  const run=(day,write=true)=>runValueDataAlarmDay(day,{write,lookAheadDays:0,nowMs:Date.parse(day+"T08:00Z"),dependencies});
  const dry=await run(firstDay,false);
  assert.deepEqual(dry.report.durableFixtureDiscoveryPendingDays,[firstDay]);
  assert.equal(fs.existsSync(path.join(root,"queue.json")),false);
  await run(firstDay);
  const rollover=await run(nextDay);
  assert.deepEqual(rollover.report.durableFixtureDiscoveryPendingDays,[firstDay,nextDay]);
  assert.equal(rollover.queue.fixtureDiscovery[firstDay].firstSeenAt,firstDay+"T08:00:00.000Z");
  recovered=true;
  const observed=await run(firstDay);
  assert.deepEqual(observed.report.durableFixtureDiscoveryPendingDays,[nextDay]);
  assert.equal(observed.queue.fixtureDiscovery[firstDay].status,"CANONICAL_ROWS_OBSERVED_COMPLETENESS_UNVERIFIED");
  assert.equal(observed.queue.fixtureDiscovery[firstDay].observedRows,1);
  assert.equal(observed.report.fullValueInputCoverageCertified,false);
  recovered=false;
  const lost=await run(firstDay);
  assert.deepEqual(lost.report.durableFixtureDiscoveryPendingDays,[firstDay,nextDay]);
  assert.equal(lost.queue.fixtureDiscovery[firstDay].firstSeenAt,firstDay+"T08:00:00.000Z");
});

test("fixture day acquisition checkpoints before request and retries only after cooldown",async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"aiml-discovery-consume-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const day="2099-10-04",nowMs=Date.parse(day+"T08:00Z");
  let calls=0;
  const dependencies={queueRoot:root,fixtures:()=>[],supplement:()=>({assessmentRowsWritten:0}),
    acquireFixtureDay:async target=>{
      calls++;assert.equal(target,day);
      const queue=JSON.parse(fs.readFileSync(path.join(root,"queue.json")));
      assert.equal(queue.fixtureDiscovery[day].lastAttemptStatus,"STARTED_UNVERIFIED");
      if(calls===1)throw Error("PROVIDER_UNAVAILABLE");
      return {ok:true};
    }};
  const run=(time,research=true)=>runValueDataAlarmDay(day,{write:true,research,lookAheadDays:0,nowMs:time,dependencies});
  const first=await run(nowMs);
  assert.equal(first.report.fixtureDiscoveryAttempts[0].status,"REQUEST_FAILED");
  assert.deepEqual(first.report.durableFixtureDiscoveryPendingDays,[day]);
  await run(nowMs+1000);assert.equal(calls,1);
  await run(nowMs+900000,false);assert.equal(calls,1);
  const retry=await run(nowMs+900000);
  assert.equal(calls,2);
  assert.equal(retry.report.fixtureDiscoveryAttempts[0].status,"REQUEST_COMPLETED_UNVERIFIED");
  assert.deepEqual(retry.report.durableFixtureDiscoveryPendingDays,[day]);
  assert.equal(retry.report.fullValueInputCoverageCertified,false);
});

test("opt-in discovery caller uses existing bounded canonical acquisition without downstream publication",async()=>{
  const calls=[];
  const acquire=createFixtureDayAcquisitionCaller(async opts=>{calls.push(opts);return {ok:true};},"2026-12-10");
  for(const invalid of ["2026-12-09","2026-12-25","2026-12-32","bad"]){
    await assert.rejects(acquire(invalid),/FIXTURE_DISCOVERY_TARGET_OUTSIDE_PROSPECTIVE_SCOPE/);
  }
  assert.equal(calls.length,0);
  await assert.rejects(acquire("2026-12-10",-1),/INVALID_DISCOVERY_CURSOR/);
  await acquire("2026-12-10");await acquire("2026-12-24",4);
  assert.deepEqual(calls.map(x=>x.dayKey),["2026-12-10","2026-12-24"]);
  assert.deepEqual(calls.map(x=>x.discoveryCursor),[0,4]);
  for(const opts of calls)assert.deepEqual({...opts,dayKey:null,discoveryCursor:null},{dayKey:null,daysBack:0,daysForward:0,chunkSize:4,discoveryCursor:null,fullPass:false,reset:false,writeLeagueAdmission:false,refreshDownstreamAfterCanonicalChange:false});
});

test("discovery cursor persists across retry without using global acquisition state",async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"aiml-discovery-cursor-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const day="2099-10-04",nowMs=Date.parse(day+"T08:00Z");
  const cursors=[];
  const dependencies={queueRoot:root,fixtures:()=>[],supplement:()=>({assessmentRowsWritten:0}),
    acquireFixtureDay:async(target,cursor)=>{
      assert.equal(target,day);cursors.push(cursor);
      return {ok:true,discoveryOnly:true,nextCursor:cursor+4,summary:{failedFetches:0,noAdapter:0}};
    }};
  const run=time=>runValueDataAlarmDay(day,{write:true,research:true,lookAheadDays:0,nowMs:time,dependencies});
  await run(nowMs);await run(nowMs+900000);
  assert.deepEqual(cursors,[0,4]);
  const queue=JSON.parse(fs.readFileSync(path.join(root,"queue.json")));
  assert.equal(queue.fixtureDiscovery[day].discoveryCursor,8);
  assert.equal(queue.fixtureDiscovery[day].status,"FIXTURE_DISCOVERY_PENDING");
});

test("discovery cannot advance past a partially failed provider chunk",async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"aiml-discovery-partial-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const day="2099-10-04",nowMs=Date.parse(day+"T08:00Z");
  const cursors=[];
  const dependencies={queueRoot:root,fixtures:()=>[],supplement:()=>({assessmentRowsWritten:0}),
    acquireFixtureDay:async(target,cursor)=>{
      assert.equal(target,day);cursors.push(cursor);
      return {ok:true,discoveryOnly:true,nextCursor:cursor+4,summary:{failedFetches:cursors.length===1?1:0,noAdapter:0}};
    }};
  const run=time=>runValueDataAlarmDay(day,{write:true,research:true,lookAheadDays:0,nowMs:time,dependencies});
  const first=await run(nowMs);
  assert.equal(first.report.fixtureDiscoveryAttempts[0].status,"REQUEST_FAILED");
  const second=await run(nowMs+900000);
  assert.deepEqual(cursors,[0,0]);
  assert.equal(second.queue.fixtureDiscovery[day].discoveryCursor,4);
  assert.equal(second.queue.fixtureDiscovery[day].status,"FIXTURE_DISCOVERY_PENDING");
});

test("partial fixture rows cannot close a failed discovery obligation on reevaluation",async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"aiml-discovery-partial-rows-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const day="2099-10-04",nowMs=Date.parse(day+"T08:00Z");
  const fixture={canonicalId:"cid_partial_rows",leagueSlug:"eng.1",homeTeam:"H",awayTeam:"A",kickoffUtc:day+"T18:00Z"};
  let acquired=false,calls=0;
  const dependencies={queueRoot:root,fixtures:()=>acquired?[fixture]:[],
    standings:()=>({ok:true}),assessments:()=>[],valueCoverage:()=>null,
    supplement:()=>({assessmentRowsWritten:0}),primarySearch:async()=>({ok:true}),
    search:async()=>({status:"NO_SOURCE"}),resultsSearch:async()=>({rows:[]}),
    acquireFixtureDay:async()=>{calls++;acquired=true;return {ok:true,discoveryOnly:true,nextCursor:4,summary:{failedFetches:1,noAdapter:0}};}};
  const first=await runValueDataAlarmDay(day,{write:true,research:true,lookAheadDays:0,nowMs,dependencies});
  assert.equal(first.report.postResearchReevaluation,true);
  assert.deepEqual(first.report.durableFixtureDiscoveryPendingDays,[day]);
  assert.equal(first.queue.fixtureDiscovery[day].observedRows,1);
  assert.equal(first.queue.fixtureDiscovery[day].discoveryCursor,undefined);
  const second=await runValueDataAlarmDay(day,{write:true,research:false,lookAheadDays:0,nowMs:nowMs+1000,dependencies});
  assert.deepEqual(second.report.durableFixtureDiscoveryPendingDays,[day]);
  assert.equal(calls,1);
});

test('autonomous team research expands to eight per league and caps cycle at 24, checkpointing each request',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'alarm-team-capacity-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const day='2099-10-04',nowMs=Date.parse(day+'T08:00Z');
 const fixtures=Array.from({length:20},(_,i)=>({canonicalId:'cid_capacity_'+i,leagueSlug:['eng.1','fra.1','ger.1','ita.1'][Math.floor(i/5)],homeTeam:'Home '+i,awayTeam:'Away '+i,kickoffUtc:day+'T18:00Z',providerIds:{flashscore:'match'+String(i).padStart(3,'0')}}));
 const calls=[];
 const dependencies={queueRoot:root,fixtures:()=>fixtures,assessments:()=>[],standings:()=>({ok:false}),valueCoverage:()=>null,supplement:()=>({assessmentRowsWritten:0,unavailableEvidence:fixtures.map(f=>({canonicalId:f.canonicalId,homeSample:1,awaySample:1}))}),primarySearch:async()=>({ok:true}),search:async()=>({status:'NO_SOURCE'}),
 resultsSearch:async slug=>({rows:[],upcomingAnchors:fixtures.filter(f=>f.leagueSlug===slug).map(f=>{const i=fixtures.indexOf(f);return {leagueSlug:slug,providerMatchId:f.providerIds.flashscore,kickoffUtc:f.kickoffUtc,home:f.homeTeam,away:f.awayTeam,homeProviderTeamId:'home'+String(i).padStart(3,'0'),awayProviderTeamId:'away'+String(i).padStart(3,'0'),homeProviderTeamSlug:'home-'+i,awayProviderTeamSlug:'away-'+i};})}),
 teamHistorySearch:async target=>{
  calls.push(target.key);
  const disk=JSON.parse(fs.readFileSync(path.join(root,'queue.json')));
  assert.equal(disk.teamHistoryAttempts[target.key].status,'STARTED_UNVERIFIED');
  return {status:'TEAM_RESULTS_AWAIT_CANONICAL_FINAL_VALIDATION',documents:[]};
 }};
 const result=await runValueDataAlarmDay(day,{write:true,research:true,lookAheadDays:0,nowMs,dependencies});
 assert.equal(calls.length,24);assert.equal(new Set(calls).size,24);
 assert.equal(Math.max(...result.report.teamHistoryResearch.map(r=>r.attempts.length)),8);
 assert.equal(result.report.teamHistoryResearch.reduce((n,r)=>n+r.deferred,0),16);
 assert.equal(result.report.futureOpen,20);
 assert.equal(result.report.fullValueInputCoverageCertified,false);
});

test('failed team request preserves evidence and does not abort remaining team targets',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'alarm-team-failure-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const day='2099-10-04',nowMs=Date.parse(day+'T08:00Z');
 const fixture={canonicalId:'cid_team_failure',leagueSlug:'egy.2',homeTeam:'A',awayTeam:'B',kickoffUtc:day+'T18:00Z',providerIds:{flashscore:'match001'}};
 const calls=[];
 const dependencies={queueRoot:root,fixtures:()=>[fixture],assessments:()=>[],standings:()=>({ok:false}),valueCoverage:()=>null,
 supplement:()=>({assessmentRowsWritten:0,unavailableEvidence:[{canonicalId:fixture.canonicalId,homeSample:1,awaySample:1}]}),
 primarySearch:async()=>({ok:true}),search:async()=>({status:'NO_SOURCE'}),
 resultsSearch:async()=>({rows:[],upcomingAnchors:[{leagueSlug:'egy.2',providerMatchId:'match001',kickoffUtc:fixture.kickoffUtc,home:'A',away:'B',homeProviderTeamId:'native01',homeProviderTeamSlug:'team-a',awayProviderTeamId:'native02',awayProviderTeamSlug:'team-b'}]}),
 teamHistorySearch:async target=>{calls.push(target.key);if(target.providerTeamId==='native01')throw Error('provider_unavailable');return {status:'NO_ELIGIBLE_RECENT_RESULTS',documents:[]};}};
 const result=await runValueDataAlarmDay(day,{write:true,research:true,lookAheadDays:0,nowMs,dependencies});
 assert.deepEqual(calls,['egy.2|native01','egy.2|native02']);
 assert.equal(result.queue.teamHistoryAttempts['egy.2|native01'].status,'SOURCE_REQUEST_FAILED');
 assert.equal(result.queue.teamHistoryAttempts['egy.2|native02'].status,'NO_ELIGIBLE_RECENT_RESULTS');
 assert.equal(result.report.teamHistoryResearch[0].attempts.length,2);
 assert.equal(result.report.futureOpen,1);
 assert.notEqual(result.queue.incidents[fixture.canonicalId].status,'RESOLVED');
 assert(result.report.acquisitionErrors.some(x=>x.stage==='team_history_source_request'&&x.key==='egy.2|native01'));
});

test('invalid team document set never reaches recovery writer, valid next target still proceeds',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'alarm-document-admission-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const day='2099-10-04',nowMs=Date.parse(day+'T08:00Z');
 const fixture={canonicalId:'cid_document_admission',leagueSlug:'egy.2',homeTeam:'A',awayTeam:'B',kickoffUtc:day+'T18:00Z',providerIds:{flashscore:'match001'}};
 let recoveryCalls=0;
 const dependencies={queueRoot:root,fixtures:()=>[fixture],assessments:()=>[],standings:()=>({ok:false}),valueCoverage:()=>null,
 supplement:()=>({assessmentRowsWritten:0,unavailableEvidence:[{canonicalId:fixture.canonicalId,homeSample:1,awaySample:1}]}),
 primarySearch:async()=>({ok:true}),search:async()=>({status:'NO_SOURCE'}),
 resultsSearch:async()=>({rows:[],upcomingAnchors:[{leagueSlug:'egy.2',providerMatchId:'match001',kickoffUtc:fixture.kickoffUtc,home:'A',away:'B',homeProviderTeamId:'native01',homeProviderTeamSlug:'team-a',awayProviderTeamId:'native02',awayProviderTeamSlug:'team-b'}]}),
 teamHistorySearch:async target=>({status:'TEAM_RESULTS_AWAIT_CANONICAL_FINAL_VALIDATION',documents:target.providerTeamId==='native01'?[{leagueSlug:'egy.2',rows:[]},{leagueSlug:'egy.2',rows:[]}]:[{leagueSlug:'egy.2',rows:[{providerMatchId:'past0001'}]}]}),
 verifiedHistoryRecovery:async(_day,bindings)=>{recoveryCalls++;assert.deepEqual(bindings.map(b=>b.target.providerTeamId),['native02']);assert.ok(fs.existsSync(path.join(root,day,'egy.2.team-native02.egy.2.results.research.json')));return {appliedMatches:0,writePaths:[]};}};
 const result=await runValueDataAlarmDay(day,{write:true,research:true,verifiedHistoryPolicy:'exact-native-future-team-v1',lookAheadDays:0,nowMs,dependencies});
 assert.equal(recoveryCalls,1);
 assert.equal(result.queue.teamHistoryAttempts['egy.2|native01'].status,'SOURCE_DOCUMENT_SET_INVALID');
 assert.equal(fs.existsSync(path.join(root,day,'egy.2.team-native01.egy.2.results.research.json')),false);
 assert.equal(result.report.futureOpen,1);
});
