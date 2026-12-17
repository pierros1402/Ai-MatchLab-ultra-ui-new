import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveDataPath } from "../storage/data-root.js";
import { canonicalFixturesForDay } from "../core/day-fixture-universe.js";
import { getDeployedOddsDay } from "../storage/odds-memory-db.js";
import { joinCanonicalFixturesWithModelAssessments } from "../core/plan-b-canonical-membership.js";
import { readTrustedStandingsState } from "../storage/trusted-standings-db.js";
import { getLeagueMeta } from "../source-discovery/league-awareness-service.js";
import { currentSeasonLabel } from "../source-discovery/season-calendar.js";
import { updateValueDataAlarm, planValueDataResearch, recordValueDataResearch } from "../core/value-data-alarm.js";
import { createPrematchVerifiedEvidence } from "../core/prematch-verified-form.js";
import { VERIFIED_HISTORY_POLICY } from './prepare-verified-history-recovery.js';

function load(file) { return JSON.parse(fs.readFileSync(file, "utf8")); }
function save(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const bytes = JSON.stringify(data, null, 2) + "\n";
  if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === bytes) return;
  const temporary = `${file}.tmp`; fs.writeFileSync(temporary, bytes); fs.renameSync(temporary, file);
}

// Production binding is opt-in until the shared writer orchestration is qualified.
export function createFixtureDayAcquisitionCaller(acquire, operationalDay) {
  if(typeof acquire!=="function"||!/^\d{4}-\d{2}-\d{2}$/.test(operationalDay))throw Error("INVALID_FIXTURE_DISCOVERY_CALLER");
  return async (target, discoveryCursor=0)=>{
    if(!/^\d{4}-\d{2}-\d{2}$/.test(target)||target<operationalDay||
      !Number.isFinite(Date.parse(target+"T12:00Z"))||
      new Date(target+"T12:00Z").toISOString().slice(0,10)!==target||
      Date.parse(target+"T12:00Z")-Date.parse(operationalDay+"T12:00Z")>14*86400000)
      throw Error("FIXTURE_DISCOVERY_TARGET_OUTSIDE_PROSPECTIVE_SCOPE");
    if(!Number.isSafeInteger(discoveryCursor)||discoveryCursor<0)throw Error('INVALID_DISCOVERY_CURSOR');
    return acquire({dayKey:target,daysBack:0,daysForward:0,chunkSize:4,discoveryCursor,
      fullPass:false,reset:false,writeLeagueAdmission:false,
      refreshDownstreamAfterCanonicalChange:false});
  };
}

export async function runValueDataAlarmDay(dayKey, { write = false, research = false, applyVerifiedContracts = false, verifiedHistoryPolicy = null, nowMs = Date.now(), lookAheadDays = 7, maxResearchLeagues = 12, researchBudgetMs = 600000, dependencies = {} } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey) || lookAheadDays < 0 || lookAheadDays > 14) throw new Error("invalid_alarm_window");
  if (!Number.isInteger(maxResearchLeagues) || maxResearchLeagues < 1 || maxResearchLeagues > 12) throw new Error("invalid_research_league_limit");
  if (research && !write) throw new Error("research_requires_persisted_alarm");
  if (!Number.isFinite(researchBudgetMs) || researchBudgetMs < 0 || researchBudgetMs > 1200000) throw new Error("invalid_research_budget");
  if(verifiedHistoryPolicy&&verifiedHistoryPolicy!==VERIFIED_HISTORY_POLICY)throw Error('invalid_verified_history_policy');
  const researchStarted = Date.now();
  // Each evaluation pass starts with a fresh history-index read boundary.
  // In particular, the recursive post-research pass must not reuse old indexes.
  if (!dependencies.fixtures || dependencies.invalidateHistoryIndexes) {
    const invalidate = dependencies.invalidateHistoryIndexes || (await import("../core/value-engine-v1.js")).invalidateValueIndexes;
    await invalidate();
  }
  const attemptedResearchTasks = [];
  const root = dependencies.queueRoot || resolveDataPath("value-data-acquisition");
  const queueFile = path.join(root, "queue.json");
  let queue = fs.existsSync(queueFile) ? load(queueFile) : null;
  queue = updateValueDataAlarm(queue, { dayKey, fixtures: [], joinedIds: [], nowMs });
  const days = [], oddsWrittenDays = [], diagnoses = {}, acquisitionErrors = [], researchFixtures = [], teamHistoryResearch = [];
  let researchDocumentsWritten = 0;
  const historyRecoveryBindings=[];
  const attemptedTeamKeys=new Set();
  const teamRequestBudget=24;
  let verifiedHistoryRecovery=null;
  let verifiedEvidence, historicalFormPreparation;
  let competitionContractPreparation = null;
  if (write && applyVerifiedContracts) {
    save(queueFile, queue);
    try {
      const { prepareVerifiedCompetitionContracts } = await import("./prepare-verified-competition-contracts.js");
      competitionContractPreparation = await prepareVerifiedCompetitionContracts(dayKey, nowMs);
    } catch (error) { acquisitionErrors.push({ day: dayKey, stage: "official_contract_preparation", error: error.message }); }
  }
  if(write&&research&&!dependencies.supplement){
    try{
      const slugs=[];
      for(let offset=0;offset<=lookAheadDays;offset++){
        const target=new Date(Date.parse(`${dayKey}T12:00Z`)+offset*86400000).toISOString().slice(0,10);
        slugs.push(...canonicalFixturesForDay(target).map(row=>row.leagueSlug));
      }
      const {preparePrimaryCompetitionContracts}=await import('./prepare-primary-competition-contracts.js');
      const primary=await preparePrimaryCompetitionContracts(dayKey,slugs,{nowMs});
      for(const result of primary.evidence||[])save(path.join(root,dayKey,`${result.proof?.slug||result.slug}.primary-contract.research.json`),result);
      competitionContractPreparation={...(competitionContractPreparation||{}),changed:primary.changed||competitionContractPreparation?.changed,
        writePaths:[...new Set([...(competitionContractPreparation?.writePaths||[]),...primary.writePaths])],primary};
    }catch(error){acquisitionErrors.push({day:dayKey,stage:'primary_contract_preparation',error:error.message});}
  }
  for (let offset = 0; offset <= lookAheadDays; offset++) {
    const day = new Date(Date.parse(`${dayKey}T12:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);
    const fixtures = (dependencies.fixtures || canonicalFixturesForDay)(day);
    researchFixtures.push(...fixtures);
    // Retain day-level discovery obligations in the existing alarm queue,
    // even when there are no canonical match IDs to create incidents for.
    queue.fixtureDiscovery ||= {};
    if (!fixtures.length) {
      const previous=queue.fixtureDiscovery[day];
      queue.fixtureDiscovery[day]={...previous,dayKey:day,status:"FIXTURE_DISCOVERY_PENDING",
        firstSeenAt:previous?.firstSeenAt||new Date(nowMs).toISOString(),
        lastObservedAt:new Date(nowMs).toISOString()};
      if(write)save(queueFile,queue);
      days.push({ day, fixtures: 0, status: "FIXTURE_DISCOVERY_PENDING" }); continue;
    }
    if(queue.fixtureDiscovery[day]){
      // Fixture presence is not proof of provider inventory completeness.
      queue.fixtureDiscovery[day]={...queue.fixtureDiscovery[day],
        status:queue.fixtureDiscovery[day].lastAttemptStatus==="REQUEST_FAILED"||queue.fixtureDiscovery[day].lastAttemptStatus==="STARTED_UNVERIFIED"?"FIXTURE_DISCOVERY_PENDING":"CANONICAL_ROWS_OBSERVED_COMPLETENESS_UNVERIFIED",
        lastObservedAt:new Date(nowMs).toISOString(),observedRows:fixtures.length};
      if(write)save(queueFile,queue);
    }
    for (const row of fixtures) {
      const slug = row.leagueSlug;
      const researchSeason = currentSeasonLabel(slug, getLeagueMeta(slug), new Date(row.kickoffUtc || `${day}T12:00Z`));
      if (!diagnoses[slug] || diagnoses[slug].researchSeason !== researchSeason) {
        const state = (dependencies.standings || readTrustedStandingsState)(slug);
        diagnoses[slug] = { reasonCodes: state.validation?.issues || state.artifact?.foundation?.reasonCodes || [],
          trustedStandingsUsable: state.ok === true,
          researchSeason };
      }
    }
    const persistedOdds = resolveDataPath("deploy-snapshots", day, "odds.json");
    const assessmentRows = dependencies.assessments ? dependencies.assessments(day) : fs.existsSync(persistedOdds) ? getDeployedOddsDay(day).matches : [];
    const join = joinCanonicalFixturesWithModelAssessments(fixtures, assessmentRows || []);
    let persistedJoined = join.summary.joinedMatches;
    const coverageFile=resolveDataPath("value","_coverage-reports",`${day}.json`);
    const valueCoverage=dependencies.valueCoverage ? dependencies.valueCoverage(day) : fs.existsSync(coverageFile) ? load(coverageFile) : null;
    const insufficientHistory=new Map((valueCoverage?.rows||[]).filter(row=>row.nullReason==='minimum_recent_sample').map(row=>[row.matchId,row]));
    // Diagnose future fixtures directly at the existing statistical read boundary.
    // Missing or invalid foundation is a HOLD, never proof of readiness.
    const diagnostic = dependencies.recentSampleDiagnosis ||
      (!dependencies.fixtures ? async fixture => {
        const {diagnoseValueRecentSample,loadValueIndexes}=await import('../core/value-engine-v1.js');
        const {currentSeason}=await import('../core/season.js');
        const season=currentSeason(new Date(fixture.kickoffUtc));
        const indexes=await loadValueIndexes(season);
        if(indexes.foundationGate)throw Error(indexes.foundationGate);
        return diagnoseValueRecentSample(fixture,indexes,season);
      } : null);
    const prospectiveHolds=new Set();
    if(diagnostic)for(const fixture of fixtures){
      if(!(Date.parse(fixture.kickoffUtc)>nowMs)||/POSTPONED|CANCELLED|CANCELED/.test(String(fixture.status||'').toUpperCase()))continue;
      try{
        const result=await diagnostic(fixture);
        if(typeof result?.ok!=='boolean')throw Error('INVALID_RECENT_SAMPLE_DIAGNOSIS');
        if(!result.ok)insufficientHistory.set(fixture.canonicalId,{minimumSample:result});
      }catch(error){
        prospectiveHolds.add(fixture.canonicalId);
        acquisitionErrors.push({day,canonicalId:fixture.canonicalId,stage:'prospective_history_diagnosis',error:error.message});
      }
    }
    const eligibleJoin=row=>!insufficientHistory.has(row.canonicalId)&&!prospectiveHolds.has(row.canonicalId);
    const usableJoinedIds=join.joinedMatches.filter(eligibleJoin).map(row=>row.canonicalId);
    queue = updateValueDataAlarm(queue, { dayKey: day, fixtures, joinedIds: usableJoinedIds, nowMs, diagnoses });
    for(const fixture of fixtures){
      const incident=queue.incidents[fixture.canonicalId];
      if(incident&&insufficientHistory.has(fixture.canonicalId)){
        incident.requiredInputs=["model_assessment","recent_team_history"];
        incident.recentHistoryDiagnosis=insufficientHistory.get(fixture.canonicalId).minimumSample||null;
        const sample=incident.recentHistoryDiagnosis;
        if(Number.isFinite(sample?.homeRawSample)&&Number.isFinite(sample?.awayRawSample))incident.modelInputDiagnosis={...incident.modelInputDiagnosis,homeSample:sample.homeRawSample,awaySample:sample.awayRawSample};
      }
    }
    if (write) save(queueFile, queue); // Durable alarm is checkpointed before attempting acquisition.
    let supplement = null;
    const upcoming = join.canonicalRowsWithoutAssessment.filter(row => Date.parse(row.kickoffUtc) > nowMs);
    if (write && upcoming.length) {
      try {
      if (!historicalFormPreparation && !dependencies.supplement) {
        const { preparePrematchHistoryForm } = await import("./prepare-prematch-history-form.js");
        historicalFormPreparation = await preparePrematchHistoryForm(nowMs);
      }
      verifiedEvidence ||= createPrematchVerifiedEvidence(nowMs);
      const produce = dependencies.supplement || (await import("./canonical-assessment-supplement.js")).supplementCanonicalAssessments;
      supplement = produce(day, { canonicalFixtures: upcoming, nowMs,
        formFn: dependencies.formFn || verifiedEvidence.formFn,
        crossFormFn: dependencies.crossFormFn || verifiedEvidence.crossFormFn });
      if (supplement.assessmentRowsWritten > 0) {
        const exportOdds = dependencies.exportOdds || (await import("./export-odds-snapshot-day.js")).exportOddsSnapshotDay;
        const exported = await exportOdds(day);
        if (exported?.ok !== true) throw new Error("alarm_odds_export_failed");
        if (exported.changed) oddsWrittenDays.push(day);
        // Resolve only from the persisted public input, not ephemeral memory.
        const persisted = dependencies.persistedOdds ? dependencies.persistedOdds(day) : load(resolveDataPath("deploy-snapshots", day, "odds.json"));
        const verified = joinCanonicalFixturesWithModelAssessments(fixtures, persisted.matches || []);
        persistedJoined = verified.summary.joinedMatches;
        queue = updateValueDataAlarm(queue, { dayKey: day, fixtures, joinedIds: verified.joinedMatches.filter(eligibleJoin).map(row => row.canonicalId), nowMs, diagnoses });
        save(queueFile, queue);
      }
      } catch (error) {
        acquisitionErrors.push({ day, error: error.message });
        supplement = { status: "ASSESSMENT_PRODUCTION_FAILED", error: error.message };
        for (const row of upcoming) {
          const incident = queue.incidents[row.canonicalId];
          if (incident && incident.status !== "RESOLVED") incident.lastProductionError = { at: new Date(nowMs).toISOString(), error: error.message };
        }
        save(queueFile, queue);
      }
    }
    if (write && supplement?.unavailableEvidence) {
      for (const evidence of supplement.unavailableEvidence) {
        const incident = queue.incidents[evidence.canonicalId];
        if (incident && incident.status !== "RESOLVED") {
          incident.modelInputDiagnosis = { ...evidence, checkedAt: new Date(nowMs).toISOString() };
        }
      }
      save(queueFile, queue);
    }
    days.push({ day, fixtures: fixtures.length, joined: persistedJoined, joinedBefore: join.summary.joinedMatches, supplement });
  }
  queue ||= { schema: "ai-matchlab.value-data-alarm.v1", incidents: {}, research: {} };
  // A separately bound acquisition caller can consume the existing durable
  // day obligations. Never treat a successful request as verified coverage.
  const fixtureDiscoveryAttempts=[];
  const acquireFixtureDay=dependencies.acquireFixtureDay;
  if(write&&research&&acquireFixtureDay){
    const due=Object.values(queue.fixtureDiscovery||{})
      .filter(row=>row.status==="FIXTURE_DISCOVERY_PENDING"&&
        /^\d{4}-\d{2}-\d{2}$/.test(row.dayKey)&&
        (!row.nextAttemptAt||Date.parse(row.nextAttemptAt)<=nowMs))
      .sort((a,b)=>Number(a.dayKey<dayKey)-Number(b.dayKey<dayKey)||a.dayKey.localeCompare(b.dayKey));
    // Reserve most of the existing research budget for team/league history.
    for(const row of due.slice(0,2)){
      if(Date.now()-researchStarted>=researchBudgetMs/4)break;
      const attempts=(row.attempts||0)+1;
      const delay=Math.min(24*3600000,15*60000*2**Math.min(attempts-1,7));
      Object.assign(row,{attempts,lastAttemptAt:new Date(nowMs).toISOString(),
        nextAttemptAt:new Date(nowMs+delay).toISOString(),lastAttemptStatus:"STARTED_UNVERIFIED"});
      save(queueFile,queue);
      try{
        const result=await acquireFixtureDay(row.dayKey,row.discoveryCursor??0);
        // The acquisition report's top-level ok can coexist with failed provider
        // requests. Do not advance past an incomplete chunk.
        const chunkComplete=result?.discoveryOnly===true&&result?.ok===true&&
          result.summary?.failedFetches===0&&result.summary?.noAdapter===0;
        if(chunkComplete&&Number.isSafeInteger(result.nextCursor)&&result.nextCursor>=0)row.discoveryCursor=result.nextCursor;
        row.lastAttemptStatus=result?.ok===true&&(!result.discoveryOnly||chunkComplete)?"REQUEST_COMPLETED_UNVERIFIED":"REQUEST_FAILED";
        const observed=await (dependencies.fixtures||canonicalFixturesForDay)(row.dayKey);
        if(Array.isArray(observed)&&observed.length){
          if(row.lastAttemptStatus==="REQUEST_COMPLETED_UNVERIFIED")row.status="CANONICAL_ROWS_OBSERVED_COMPLETENESS_UNVERIFIED";
          if(row.observedRows!==observed.length)researchDocumentsWritten++;
          row.observedRows=observed.length;
        }
      }catch(error){
        row.lastAttemptStatus="REQUEST_FAILED";
        acquisitionErrors.push({day:row.dayKey,stage:"fixture_discovery_recovery",error:error.message});
      }
      fixtureDiscoveryAttempts.push({dayKey:row.dayKey,status:row.lastAttemptStatus,attempts});
      save(queueFile,queue);
    }
  }
  const researchPlan = planValueDataResearch(queue, nowMs, maxResearchLeagues);
  const researchTasks = researchPlan.selected;
  if (research && researchTasks.length && Date.now()-researchStarted<researchBudgetMs) {
    const primarySearch = dependencies.primarySearch || (await import("./refresh-standings-from-flashscore.js")).refreshStandingsFromFlashscore;
    let primary;
    try {
      primary = await primarySearch({ leagues: [...new Set(researchTasks.map(task => task.incidents[0].leagueSlug))], offsets: [-1, 0, 1, 2, 3] });
    } catch (error) { primary = { ok: false, error: error.message }; }
    if (!dependencies.primarySearch) {
      const { readStandingsEvidence } = await import("../storage/standings-memory-db.js");
      for (const refreshed of primary.refreshed || []) {
        save(path.join(root, dayKey, `${refreshed.slug}.primary.research.json`), {
          source: "flashscore", acquiredAt: new Date(nowMs).toISOString(),
          evidence: readStandingsEvidence(refreshed.slug), authorityPromotionAllowed: false });
      }
    }
    const search = dependencies.search || (await import("../source-discovery/standings-researcher.js")).researchStandings;
    const resultsSearch = dependencies.resultsSearch || (await import("../source-discovery/recent-results-researcher.js")).researchRecentResults;
    for (const task of researchTasks) {
      if (Date.now() - researchStarted >= researchBudgetMs) break;
      attemptedResearchTasks.push(task.key);
      const incident = task.incidents[0], meta = getLeagueMeta(incident.leagueSlug);
      let recentResults;
      try {
        const evidence = await resultsSearch(incident.leagueSlug, { nowMs });
        evidence.requiredTeamEvidence = task.incidents.map(row => ({ canonicalId: row.canonicalId,
          home: row.home, away: row.away, diagnosis: row.modelInputDiagnosis || null }));
        save(path.join(root, dayKey, `${incident.leagueSlug}.results.research.json`), evidence);
        if (evidence.rows?.length) researchDocumentsWritten++;
        if (!dependencies.resultsSearch || dependencies.teamHistorySearch) {
          // A newly acquired league feed may supply the native identity proof
          // needed to research an ESPN-only fixture's team in this same cycle.
          if (evidence.rows?.length && !dependencies.supplement) {
            try { verifiedEvidence = createPrematchVerifiedEvidence(Math.max(nowMs, Date.now())); }
            catch (error) { acquisitionErrors.push({ day: dayKey, stage: "research_evidence_validation", error: error.message }); }
          }
          const { selectTeamHistoryTargets, researchTeamHistory } = await import("../source-discovery/team-history-researcher.js");
          queue.teamHistoryAttempts ||= {};
          const selection = selectTeamHistoryTargets(evidence, task.incidents, researchFixtures, queue.teamHistoryAttempts, nowMs, 8, verifiedEvidence?.providerIdentityLinker);
          const attempts = [];
          // Retain every observed target independently of the current selection
          // capacity. A target record is a research obligation, not identity or
          // result authority. Fresh exact anchors remain mandatory on retry.
          queue.teamHistoryObligations ||= {};
          for(const target of [...selection.targets,...selection.deferredTargets]){
            const old=queue.teamHistoryObligations[target.key];
            queue.teamHistoryObligations[target.key]={...old,key:target.key,leagueSlug:target.leagueSlug,providerTeamId:target.providerTeamId,canonicalId:target.canonicalId,kickoffUtc:target.kickoffUtc,firstSeenAt:old?.firstSeenAt||new Date(nowMs).toISOString(),lastSeenAt:new Date(nowMs).toISOString(),status:'OPEN_RESEARCH_REQUIRED',valueInputVerified:false};
          }
          save(queueFile,queue);
          let deferredByBudget=0, deferredDuplicate=0;
          for (const target of selection.targets) {
            if(attemptedTeamKeys.has(target.key)){deferredDuplicate++;continue;}
            if(attemptedTeamKeys.size>=teamRequestBudget||Date.now()-researchStarted>=researchBudgetMs||Date.parse(target.kickoffUtc)<=Math.max(nowMs,Date.now())){
              deferredByBudget++;
              continue;
            }
            attemptedTeamKeys.add(target.key);
            const priorAttempt=queue.teamHistoryAttempts[target.key];
            queue.teamHistoryAttempts[target.key]={attemptedAt:new Date(Math.max(nowMs,Date.now())).toISOString(),team:target.team,status:'STARTED_UNVERIFIED',priorStatus:priorAttempt?.status||null};
            queue.teamHistoryObligations[target.key].status='OPEN_REQUEST_STARTED_UNVERIFIED';
            save(queueFile,queue);
            let teamEvidence;
            try {
              teamEvidence = await (dependencies.teamHistorySearch || researchTeamHistory)(target, { nowMs:Math.max(nowMs,Date.now()) });
            } catch(error) {
              // This is a read-only source request. Keep the failed attempt
              // visible and continue to other eligible teams in this cycle.
              const failure={attemptedAt:new Date(Math.max(nowMs,Date.now())).toISOString(),team:target.team,status:'SOURCE_REQUEST_FAILED',error:error.message,documents:0};
              queue.teamHistoryAttempts[target.key]=failure;attempts.push(failure);
              queue.teamHistoryObligations[target.key].status='OPEN_SOURCE_REQUEST_FAILED';
              acquisitionErrors.push({day:dayKey,stage:'team_history_source_request',key:target.key,error:error.message});
              save(queueFile,queue);
              continue;
            }
            // Persist and validate the complete document set before handing
            // any binding to the recovery writer. A partial response is not
            // a verified consumer input.
            const documents=teamEvidence?.documents;
            if(!teamEvidence||typeof teamEvidence.status!=='string'||!teamEvidence.status||!Array.isArray(documents)||documents.some(doc=>!doc||!/^[a-zA-Z0-9_.-]+$/.test(doc.leagueSlug||"")||!Array.isArray(doc.rows))||new Set(documents.map(doc=>doc.leagueSlug)).size!==documents.length){
              const failure={attemptedAt:new Date(Math.max(nowMs,Date.now())).toISOString(),team:target.team,status:'SOURCE_DOCUMENT_SET_INVALID',documents:0};
              queue.teamHistoryAttempts[target.key]=failure;attempts.push(failure);
              queue.teamHistoryObligations[target.key].status='OPEN_SOURCE_DOCUMENT_SET_INVALID';
              acquisitionErrors.push({day:dayKey,stage:'team_history_document_validation',key:target.key,error:'SOURCE_DOCUMENT_SET_INVALID'});
              save(queueFile,queue);
              continue;
            }
            save(path.join(root, dayKey, `${incident.leagueSlug}.team-${target.providerTeamId}.research.json`), teamEvidence);
            for (const doc of teamEvidence.documents || []) {
              if (!/^[a-zA-Z0-9_.-]+$/.test(doc.leagueSlug || "")) throw new Error("invalid_team_history_competition");
              save(path.join(root, dayKey, `${incident.leagueSlug}.team-${target.providerTeamId}.${doc.leagueSlug}.results.research.json`), doc);
              if (doc.rows?.length) researchDocumentsWritten++;
            }
            historyRecoveryBindings.push({target,documents});
            const attempt = { attemptedAt: new Date(Math.max(nowMs,Date.now())).toISOString(), team: target.team, status: teamEvidence.status,
              observedRecentResults: teamEvidence.observedRecentResults || 0, unmappedCompetitions: teamEvidence.unmappedCompetitions || [],
              documents: teamEvidence.documents?.length || 0, url: teamEvidence.url };
            queue.teamHistoryAttempts[target.key] = attempt; attempts.push(attempt);
            queue.teamHistoryObligations[target.key].status=documents.some(doc=>doc.rows.length>0)?'OPEN_CONSUMER_VERIFICATION_REQUIRED':'OPEN_SOURCE_EVIDENCE_INSUFFICIENT';
            save(queueFile, queue);
          }
          teamHistoryResearch.push({ leagueSlug: incident.leagueSlug, attempts, deferred: selection.deferred+deferredByBudget+deferredDuplicate, deferredByBudget, deferredDuplicate, unresolved: selection.unresolved });
        }
        recentResults = { status: evidence.status, rows: evidence.rows?.length || 0, url: evidence.url,
          valueInputVerified: false, authorityPromotionAllowed: false };
      } catch (error) { recentResults = { status: "SOURCE_REQUEST_FAILED", error: error.message }; }
      let result;
      try {
        const evidence = await search(incident.leagueSlug, meta.name, meta.country, {
          season: incident.diagnosis.researchSeason, allowSearch: true, timeoutMs: 8000 });
        result = { status: evidence.status, primarySource: primary, source: evidence.source, url: evidence.url,
          rows: evidence.rowCount, trail: evidence.trail, confidence: evidence.confidence,
          authorityPromotionAllowed: false, valueInputVerified: false };
        save(path.join(root, dayKey, `${incident.leagueSlug}.research.json`), evidence);
      } catch (error) { result = { status: "SOURCE_SEARCH_FAILED", primarySource: primary, error: error.message }; }
      result.recentResults = recentResults;
      recordValueDataResearch(queue, task, result, nowMs);
      save(queueFile, queue);
    }
  }
  if(research&&verifiedHistoryPolicy&&historyRecoveryBindings.length){
    try{
      const recover=dependencies.verifiedHistoryRecovery||(await import('./apply-verified-history-recovery.js')).recoverVerifiedHistory;
      verifiedHistoryRecovery=await recover(dayKey,historyRecoveryBindings,{fixtures:researchFixtures,sourcePolicy:verifiedHistoryPolicy,
        nowFn:()=>Math.max(nowMs,Date.now()),resolveProviderIdentity:verifiedEvidence?.providerIdentityLinker});
      if(verifiedHistoryRecovery.appliedMatches>0)researchDocumentsWritten++;
    }catch(error){
      acquisitionErrors.push({day:dayKey,stage:'verified_history_recovery',error:error.message});
      verifiedHistoryRecovery={sourcePolicy:verifiedHistoryPolicy,appliedMatches:0,writePaths:[],error:error.message,fullCoverageCertified:false};
    }
    save(path.join(root,dayKey,'verified-history-recovery.report.research.json'),verifiedHistoryRecovery);
  }
  const open = Object.values(queue.incidents).filter(row => row.status !== "RESOLVED");
  const report = { schema: "ai-matchlab.value-data-alarm-day.v1", generatedAt: new Date(nowMs).toISOString(), dayKey, lookAheadDays, write, research,
    openIncidents: open.length, historicalOpen: open.filter(row => row.status === "HISTORICAL_GAP_OPEN").length,
    futureOpen: open.filter(row => Date.parse(row.kickoffUtc) > nowMs).length,
    urgentWithin24Hours: open.filter(row => Date.parse(row.kickoffUtc) > nowMs && Date.parse(row.kickoffUtc) - nowMs <= 86400000).length,
    researchTasks: researchTasks.map(task => ({ key: task.key, fixtures: task.incidents.length })),
    attemptedResearchTasks, deferredResearchTasks: researchPlan.due.filter(task => !attemptedResearchTasks.includes(task.key)).map(task => task.key),
    researchBacklog: {dueGroups:researchPlan.due.length,selectedGroups:researchTasks.length,
      deferredByCapacity:researchPlan.deferredByCapacity.map(task=>task.key),
      deferredByBudget:researchTasks.filter(task=>!attemptedResearchTasks.includes(task.key)).map(task=>task.key)},
    researchBudgetMs,
    fixtureDiscoveryPendingDays: days.filter(row => row.status === "FIXTURE_DISCOVERY_PENDING").map(row => row.day),
    fixtureDiscoveryAttempts,
    durableFixtureDiscoveryPendingDays: Object.values(queue.fixtureDiscovery||{}).filter(row=>row.status==="FIXTURE_DISCOVERY_PENDING").map(row=>row.dayKey).sort(),
    fullValueInputCoverageCertified: false,
    readinessCompleteScope: "assessment_join_and_known_recent_history_gaps; not all optional data",
    readinessComplete: open.length === 0 && days.every(row => row.status !== "FIXTURE_DISCOVERY_PENDING"),
    days, oddsWrittenDays, acquisitionErrors, teamHistoryResearch, competitionContractPreparation, historicalFormPreparation: historicalFormPreparation || null,
    verifiedFinalForm: verifiedEvidence?.verifiedFinalForm || null, verifiedHistoryRecovery,
    historyCompetitionValidation: verifiedEvidence?.historyCompetitionValidation || null, frozenPredictionsRegenerated: false,
    resolvedOnlyByVerifiedAssessmentJoin: true, incidentsExpireAutomatically: false };
  if (write) { save(queueFile, queue); save(path.join(root, `${dayKey}.json`), report); }
  if (research && researchDocumentsWritten > 0) {
    // Consume newly discovered evidence in this cycle, with a fresh time guard
    // so research crossing kickoff cannot create a post-kickoff prediction.
    const consumed = await runValueDataAlarmDay(dayKey, { write, research: false, nowMs: Math.max(nowMs, Date.now()),
      lookAheadDays, maxResearchLeagues, verifiedHistoryPolicy, dependencies });
    Object.assign(consumed.report, { research: true, researchTasks: report.researchTasks, attemptedResearchTasks, deferredResearchTasks: report.deferredResearchTasks, researchBacklog:report.researchBacklog, researchBudgetMs, teamHistoryResearch,
      postResearchReevaluation: true, fixtureDiscoveryAttempts, oddsWrittenDays: [...new Set([...oddsWrittenDays, ...consumed.report.oddsWrittenDays])],
      acquisitionErrors: [...acquisitionErrors, ...consumed.report.acquisitionErrors], competitionContractPreparation,verifiedHistoryRecovery,
      historicalFormPreparation: historicalFormPreparation?.changed ? historicalFormPreparation : consumed.report.historicalFormPreparation });
    save(path.join(root, `${dayKey}.json`), consumed.report);
    return consumed;
  }
  return { report, queue };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const limitIndex = process.argv.indexOf("--max-research-leagues");
  const cliDay=process.argv[2];
  const enableDiscovery=process.argv.includes("--recover-fixture-days");
  if(enableDiscovery&&(!process.argv.includes("--write")||!process.argv.includes("--research")))
    throw Error("FIXTURE_DISCOVERY_REQUIRES_WRITE_AND_RESEARCH");
  const dependencies=enableDiscovery?{acquireFixtureDay:createFixtureDayAcquisitionCaller(
    (await import("./run-fixture-acquisition-chunk.js")).runFixtureAcquisitionChunk,cliDay)}:{};
  const { report } = await runValueDataAlarmDay(cliDay, { dependencies, write: process.argv.includes("--write"), research: process.argv.includes("--research"), applyVerifiedContracts: process.argv.includes("--apply-verified-contracts"),
    verifiedHistoryPolicy:process.env.VALUE_VERIFIED_HISTORY_POLICY||null,
    maxResearchLeagues: limitIndex < 0 ? 12 : Number(process.argv[limitIndex + 1]) });
  console.log(JSON.stringify(report, null, 2));
}
