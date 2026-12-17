import fs from "fs";
import path from "path";
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "url";

import {
  buildCompetitionFormatRegistryIndex,
  expectedCompetitionPhaseMatches,
  registryAuthoritySummary,
  resolveCompetitionFormatContract,
  validateCompetitionFormatRegistry
} from "./competition-format-registry.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const registryPath = path.resolve(__dirname, "..", "..", "data", "competition-format-registry", "registry.v1.json");

function loadRegistry() {
  return JSON.parse(fs.readFileSync(registryPath, "utf8"));
}

test("production registry schema validates and coverage is internally exact", () => {
  const registry = loadRegistry();
  const validation = validateCompetitionFormatRegistry(registry);
  assert.equal(validation.ok, true, JSON.stringify(validation.issues, null, 2));
  assert.equal(validation.contractCount, 177);
  assert.equal(validation.errorCount, 0);

  const summary = registryAuthoritySummary(registry);
  assert.deepEqual(
    {
      contracts: summary.contracts,
      enabled: summary.enabled,
      phaseAuthority: summary.phaseAuthority,
    },
    {
      contracts: 177,
      enabled: 172,
      phaseAuthority: 0,
    }
  );
  assert.ok(summary.teamCountAuthority >= 8, "reviewed baseline authority must not regress as verified sources are added");
  assert.ok(summary.unverified < summary.contracts, "registry must retain verified authority");
});

test("contract resolver selects exact league and season", () => {
  const registry = loadRegistry();
  const index = buildCompetitionFormatRegistryIndex(registry);
  const contract = resolveCompetitionFormatContract(index, "bol.1", "2026");
  assert.equal(contract.contractId, "bol.1@2026#v1");
  assert.deepEqual(contract.authority.scopes, ["TEAM_COUNT"]);
  assert.equal(contract.teamCount.rule.value, 16);
  assert.equal(resolveCompetitionFormatContract(index, "bol.1", "1900"), null);
});

test("duplicate contract IDs fail registry validation", () => {
  const registry = loadRegistry();
  registry.contracts.push(structuredClone(registry.contracts[0]));
  registry.coverage.contractCount += 1;
  if (registry.contracts.at(-1).competition.enabled) registry.coverage.enabledContractCount += 1;
  else registry.coverage.disabledContractCount += 1;
  if (["UNVERIFIED", "NO_BASELINE"].includes(registry.contracts.at(-1).authority.status)) {
    registry.coverage.unverifiedContractCount += 1;
  }

  const validation = validateCompetitionFormatRegistry(registry);
  assert.equal(validation.ok, false);
  assert.ok(validation.issues.some(item => item.code === "CONTRACT_ID_DUPLICATE"));
  assert.ok(validation.issues.some(item => item.code === "CONTRACT_KEY_DUPLICATE"));
});

test("strict team-count enforcement is forbidden without authority", () => {
  const registry = loadRegistry();
  const contract = registry.contracts.find(item => item.authority.status === "UNVERIFIED");
  contract.teamCount.enforcement = "STRICT_REPORT_ONLY";
  const validation = validateCompetitionFormatRegistry(registry);
  assert.equal(validation.ok, false);
  assert.ok(validation.issues.some(item => item.code === "TEAM_COUNT_STRICT_WITHOUT_AUTHORITY"));
});

test("TEAM_COUNT authority requires primary official or regulation evidence", () => {
  const registry = loadRegistry();
  const contract = registry.contracts.find(item => item.competition.slug === "col.1");
  contract.authority.evidence = contract.authority.evidence.map(item => ({
    ...item,
    sourceClass: "TRUSTED_SECONDARY"
  }));

  const validation = validateCompetitionFormatRegistry(registry);
  assert.equal(validation.ok, false);
  assert.ok(validation.issues.some(item => item.code === "TEAM_COUNT_PRIMARY_EVIDENCE_REQUIRED"));
});


// Synthetic contracts exercise rule semantics only; no real league authority
// is promoted by these tests.
function scheduleFixture(mode="ROUND_ROBIN"){
  const registry=loadRegistry();
  const c=registry.contracts.find(x=>x.competition.slug==="eng.1");
  c.authority.scopes.push("PHASE_STRUCTURE","MATCH_SCHEDULE");
  c.authority.evidence[0].supports.push("PHASE_STRUCTURE","MATCH_SCHEDULE");
  const phase=c.tableModel.phases[0];
  phase.required=true;phase.authority="VERIFIED";
  phase.matchSchedule=mode==="ROUND_ROBIN"?{mode,meetingsPerPair:2,completedOn:"2027-05-30"}:{mode,matchDates:["2026-08-20","2026-08-20","2026-09-10"],completeThrough:"2026-09-30",completeSeason:false};
  registry.coverage.phaseAuthorityCount++;
  return registry;
}
test("team count alone never grants an expected schedule denominator",()=>{
  const r=expectedCompetitionPhaseMatches(loadRegistry(),"eng.1","2026-2027","regular");
  assert.equal(r.expected,null);assert.equal(r.status,"UNKNOWN");
});
test("official round robin derives full season count but not an unverified cutoff",()=>{
  const r=scheduleFixture();
  assert.equal(validateCompetitionFormatRegistry(r).ok,true);
  assert.equal(expectedCompetitionPhaseMatches(r,"eng.1","2026-2027","regular").expected,380);
  assert.equal(expectedCompetitionPhaseMatches(r,"eng.1","2026-2027","regular",{cutoffDay:"2026-12-11"}).expected,null);
  assert.equal(expectedCompetitionPhaseMatches(r,"eng.1","2026-2027","regular",{cutoffDay:"2027-05-30"}).expected,380);
  assert.equal(expectedCompetitionPhaseMatches(r,"eng.1","2025-2026","regular").expected,null);
  assert.equal(expectedCompetitionPhaseMatches(r,"eng.1","2026-2027","playoff").expected,null);
});
test("dated schedule supports exact cutoff but does not extrapolate later fixtures",()=>{
  const r=scheduleFixture("OFFICIAL_DATED_SCHEDULE");
  assert.equal(validateCompetitionFormatRegistry(r).ok,true);
  assert.equal(expectedCompetitionPhaseMatches(r,"eng.1","2026-2027","regular",{cutoffDay:"2026-08-20"}).expected,2);
  assert.equal(expectedCompetitionPhaseMatches(r,"eng.1","2026-2027","regular",{cutoffDay:"2026-08-19"}).expected,0);
  assert.equal(expectedCompetitionPhaseMatches(r,"eng.1","2026-2027","regular",{cutoffDay:"2026-10-01"}).expected,null);
  assert.equal(expectedCompetitionPhaseMatches(r,"eng.1","2026-2027","regular").expected,null);
});
test("schedule authority rejects secondary evidence and invalid round counts",()=>{
  const r=scheduleFixture(),c=r.contracts.find(x=>x.competition.slug==="eng.1");
  c.authority.evidence[0].sourceClass="AGGREGATOR";
  assert.equal(validateCompetitionFormatRegistry(r).ok,false);
  assert.equal(expectedCompetitionPhaseMatches(r,"eng.1","2026-2027","regular").expected,null);
  const t=scheduleFixture();t.contracts.find(x=>x.competition.slug==="eng.1").tableModel.phases[0].matchSchedule.meetingsPerPair=0;
  assert.equal(validateCompetitionFormatRegistry(t).ok,false);
});
