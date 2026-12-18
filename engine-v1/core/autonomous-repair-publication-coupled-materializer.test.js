import test from "node:test";
import {stageIsolatedPublicationPreview} from "./isolated-publication-sandbox.js";
import {rmSync} from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import {
  computeDeploySnapshotManifestHash,
} from "./deploy-snapshot-release-contract.js";
import {
  planCPredictionSignature,
  buildPlanCShadowExportAudit,
  unavailablePlanCShadowDay,
} from "../value/plan-c-shadow-export.js";
import {
  AUTONOMOUS_REPAIR_PUBLICATION_COUPLED_MATERIAL_SCHEMA,
  assertIsolatedPublicationPreservation,
  AUTONOMOUS_REPAIR_PUBLICATION_PRODUCER_POLICY,
  buildAutonomousRepairPublicationCoupledMaterialBundle,
  validateAutonomousRepairPublicationCoupledMaterialBundle,
} from "./autonomous-repair-publication-coupled-materializer.js";

const DAY = "2026-07-08";
const ID = "cid_publication_coupled_test_20260708";
const BUILD_AT = "2026-09-16T12:00:00.000Z";

function prettyBytes(value, trailingNewline = true) {
  return Buffer.from(
    `${JSON.stringify(value, null, 2)}${trailingNewline ? "\n" : ""}`,
    "utf8",
  );
}

function overlay() {
  return {
    resolveEvidenceFixtureId(value) {
      const text = String(value ?? "").trim();
      return {
        ok: true,
        managed: false,
        sourceFixtureId: text,
        resolvedFixtureId: text,
        sourceRole: "unmanaged",
      };
    },
  };
}

function sourceManifest({ planC = true, valueAudit = false } = {}) {
  const manifest = {
    ok: true,
    date: DAY,
    generatedAt: "2026-07-08T23:00:00.000Z",
    startedAt: "2026-07-08T22:59:00.000Z",
    source: "local_canonical_export",
    version: "deploy-snapshot-v2",
    fixturesSource: "canonical",
    files: {
      fixtures: "fixtures.json",
      value: "value.json",
      valueAudit: valueAudit ? "value-audit.json" : null,
      ...(planC
        ? {
            planCShadow: "plan-c-shadow.json",
            planCShadowAudit: "plan-c-shadow-audit.json",
          }
        : {}),
      detailsDir: "details",
    },
    fileHashes: {
      "fixtures.json": "0".repeat(64),
      "value.json": "1".repeat(64),
      ...(valueAudit ? { "value-audit.json": "2".repeat(64) } : {}),
      ...(planC
        ? {
            "plan-c-shadow.json": "3".repeat(64),
            "plan-c-shadow-audit.json": "4".repeat(64),
          }
        : {}),
    },
    counts: {
      fixtures: 1,
      valuePicks: 0,
      ...(planC
        ? {
            planCShadowPredictions: 0,
            planCShadowPicks: 0,
          }
        : {}),
      details: 1,
      detailsMatchedToFixtures: 1,
      orphanDetailsRemoved: 0,
      detailsMissingForFixtures: 0,
    },
    valueGate: {
      fixtures: 1,
      valuePicks: 0,
      valueSource: "local_value_file",
      valueFreshAgainstCanonical: null,
      ok: true,
    },
    fixturesByLeague: { "test.1": 1 },
    coverage: {},
    sizes: {
      fixturesMb: 0,
      valueMb: 0,
      ...(planC ? { planCShadowMb: 0 } : {}),
      detailsTotalMb: 0,
      largestDetail: { file: null, bytes: 0, mb: 0 },
    },
    details: [],
  };
  manifest.hash = computeDeploySnapshotManifestHash(manifest);
  return manifest;
}

function fixtureRow(id = ID) {
  return {
    canonicalId: id,
    matchId: id,
    dayKey: DAY,
    leagueSlug: "test.1",
    status: "PRE",
    rawStatus: "SCHEDULED",
    minute: "",
    scoreHome: null,
    scoreAway: null,
  };
}

function fixtureUniverse(rows = [fixtureRow()]) {
  return {
    source: "canonical_with_runtime_overlay",
    canonicalFixtureCount: rows.length,
    sourceFixtureJsonCount: rows.length,
    fixtureJsonCount: rows.length,
    snapshotRescuedCount: 0,
    snapshotRescuedLeagues: [],
    runtimeOverlayCount: 0,
    runtimeOnlyExcludedCount: 0,
    runtimeOnlyExcludedIds: [],
    outsideTargetDayRuntimeCount: 0,
    outsideTargetDayRuntimeIds: [],
    ambiguousRuntimeCount: 0,
    ambiguousCanonicalAliasCount: 0,
    fixtures: rows,
  };
}

function fixturesAll() {
  return {
    matches: [],
  };
}

function detailPayload(id = ID) {
  return {
    matchId: id,
    basic: {
      canonicalId: id,
      matchId: id,
    },
    valueSummary: { count: 0, picks: [] },
    meta: { valueSynced: false },
  };
}

function detailRecord(path, payload) {
  return {
    path,
    detail: payload,
  };
}

function detailInventory(id = ID) {
  return [
    `data/deploy-snapshots/${DAY}/details/${id}.json`,
  ];
}

function sourceDetails(id = ID) {
  return [
    detailRecord(
      `data/details/${DAY}/${id}.json`,
      detailPayload(id),
    ),
  ];
}

function valueBytes() {
  return prettyBytes({
    ok: true,
    date: DAY,
    source: "local_value_file",
    count: 0,
    picks: [],
  });
}

function valueAuditBytes() {
  return prettyBytes({
    ok: true,
    date: DAY,
    generatedAt: "2026-07-08T23:00:00.000Z",
    source: "value_audit_test",
  });
}

function validPlanCSourceBytes() {
  const prediction = {
    schema: "ai-matchlab.plan-c-shadow-prediction.v1.2",
    canonicalFixtureId: ID,
    identityCategory: "both",
    eloApplied: true,
    planCPick: true,
    baseline: { pOver25: 0.55 },
    adjusted: { pOver25: 0.61 },
    snapshotRetrievedAt: "2026-07-08T10:00:00.000Z",
    predictionCreatedAt: "2026-07-08T10:05:00.000Z",
    kickoffUtc: "2026-07-08T18:00:00.000Z",
  };
  prediction.predictionSignature = planCPredictionSignature(prediction);

  return prettyBytes({
    schema: "ai-matchlab.plan-c-shadow-day.v1",
    ok: true,
    available: true,
    mode: "SHADOW",
    productionEligible: false,
    date: DAY,
    generatedAt: "2026-07-08T10:06:00.000Z",
    sourcePredictionSetHash: "a".repeat(64),
    count: 1,
    pickCount: 1,
    entries: [
      {
        prediction,
        settlement: { state: "PENDING", truth: null },
      },
    ],
  });
}

function buildInput(overrides = {}) {
  return {
    dayKey: DAY,
    sourceManifestBytes: prettyBytes(sourceManifest()),
    fixtureUniverse: fixtureUniverse(),
    fixturesAll: fixturesAll(),
    detailInventoryPaths: detailInventory(),
    sourceDetails: sourceDetails(),
    existingDeployDetails: [],
    preserveExistingDetails: true,
    overlay: overlay(),
    valueBytes: valueBytes(),
    valueAuditBytes: null,
    planCSourceBytes: null,
    planCSourceMissing: true,
    buildTimestamp: BUILD_AT,
    ...overrides,
  };
}

function lfNormalizedSourceSha256(relativeUrl) {
  const text = readFileSync(
    new URL(relativeUrl, import.meta.url),
    "utf8",
  ).replace(/\r\n?/gu, "\n");
  return createHash("sha256")
    .update(text, "utf8")
    .digest("hex");
}

function decode(row) {
  return Buffer.from(row.contentBase64, "base64");
}

test("materializes a deterministic zero-authority coupled release bundle", () => {
  const left = buildAutonomousRepairPublicationCoupledMaterialBundle(
    buildInput(),
  );
  const right = buildAutonomousRepairPublicationCoupledMaterialBundle(
    buildInput(),
  );

  assert.equal(left.schema, AUTONOMOUS_REPAIR_PUBLICATION_COUPLED_MATERIAL_SCHEMA);
  assert.equal(left.bundleFingerprint, right.bundleFingerprint);
  assert.deepEqual(left, right);
  assert.equal(left.requiresTargetStateVerification, true);
  assert.deepEqual(left.authority, {
    readOnly: true,
    filesystemWriteAuthorized: false,
    repairAuthorized: false,
    executionAuthorized: false,
    rollbackExecutionAuthorized: false,
    workflowMutationAuthorized: false,
    authorizationGranted: false,
  });
  assert.deepEqual(
    validateAutonomousRepairPublicationCoupledMaterialBundle(left),
    { ok: true, errors: [] },
  );
});

test("keeps frozen Value out of mutations while binding its exact bytes", () => {
  const artifact = buildAutonomousRepairPublicationCoupledMaterialBundle(
    buildInput(),
  );
  const valuePath = `data/deploy-snapshots/${DAY}/value.json`;

  assert.equal(
    artifact.mutations.some(row => row.targetPath === valuePath),
    false,
  );
  const binding = artifact.immutableBindings.find(
    row => row.targetPath === valuePath,
  );
  assert.ok(binding);
  assert.equal(binding.role, "IMMUTABLE_FROZEN_VALUE");
  assert.deepEqual(decode(binding), valueBytes());

  const manifestRow = artifact.mutations.find(
    row => row.role === "DERIVED_MANIFEST",
  );
  const manifest = JSON.parse(decode(manifestRow).toString("utf8"));
  assert.equal(typeof manifest.fileHashes["value.json"], "string");
});

test("derives the missing-source Plan C payload and audit with production bytes", () => {
  const artifact = buildAutonomousRepairPublicationCoupledMaterialBundle(
    buildInput(),
  );
  const shadow = artifact.mutations.find(
    row => row.role === "DERIVED_PLAN_C_SHADOW",
  );
  const audit = artifact.mutations.find(
    row => row.role === "DERIVED_PLAN_C_SHADOW_AUDIT",
  );

  assert.ok(shadow);
  assert.ok(audit);
  assert.equal(decode(shadow).toString("utf8").endsWith("\n"), false);
  assert.equal(decode(audit).toString("utf8").endsWith("\n"), false);
  const payload = JSON.parse(decode(shadow).toString("utf8"));
  const auditPayload = JSON.parse(decode(audit).toString("utf8"));
  assert.equal(payload.available, false);
  assert.equal(payload.reason, "missing_plan_c_shadow_day_artifact");
  assert.equal(auditPayload.exportedAt, BUILD_AT);
  assert.equal(auditPayload.officialPlansUnaffected, true);
  assert.equal(artifact.planC.sourceMissing, true);
  assert.equal(artifact.planC.sourceSha256, null);
});

test("binds a validated available Plan C source by raw source sha", () => {
  const source = validPlanCSourceBytes();
  const artifact = buildAutonomousRepairPublicationCoupledMaterialBundle(
    buildInput({
      planCSourceMissing: false,
      planCSourceBytes: source,
    }),
  );

  assert.equal(artifact.planC.declared, true);
  assert.equal(artifact.planC.sourceMissing, false);
  assert.match(artifact.planC.sourceSha256, /^[0-9a-f]{64}$/u);
  assert.equal(artifact.planC.available, true);
  assert.equal(artifact.planC.count, 1);
  assert.equal(artifact.planC.pickCount, 1);
});

test("preserves declared value-audit as an immutable release binding", () => {
  const auditBytes = valueAuditBytes();
  const artifact = buildAutonomousRepairPublicationCoupledMaterialBundle(
    buildInput({
      sourceManifestBytes: prettyBytes(
        sourceManifest({ planC: true, valueAudit: true }),
      ),
      valueAuditBytes: auditBytes,
    }),
  );

  const path = `data/deploy-snapshots/${DAY}/value-audit.json`;
  const binding = artifact.immutableBindings.find(row => row.targetPath === path);
  assert.ok(binding);
  assert.deepEqual(decode(binding), auditBytes);
  assert.equal(
    artifact.mutations.some(row => row.targetPath === path),
    false,
  );
});

test("legacy manifests without Plan C do not invent shadow release files", () => {
  const artifact = buildAutonomousRepairPublicationCoupledMaterialBundle(
    buildInput({
      sourceManifestBytes: prettyBytes(sourceManifest({ planC: false })),
      planCSourceMissing: false,
      planCSourceBytes: null,
    }),
  );

  assert.equal(artifact.planC.declared, false);
  assert.equal(
    artifact.mutations.some(row => row.targetPath.includes("plan-c-shadow")),
    false,
  );
});

test("fails closed on ambiguous or missing coupled Plan C source state", () => {
  assert.throws(
    () =>
      buildAutonomousRepairPublicationCoupledMaterialBundle(
        buildInput({
          planCSourceMissing: true,
          planCSourceBytes: validPlanCSourceBytes(),
        }),
      ),
    /plan_c_source_ambiguous/u,
  );

  assert.throws(
    () =>
      buildAutonomousRepairPublicationCoupledMaterialBundle(
        buildInput({
          planCSourceMissing: false,
          planCSourceBytes: null,
        }),
      ),
    /plan_c_source_required/u,
  );
});

test("fails closed on frozen value-audit binding mismatch and incomplete authoritative detail inventory", () => {
  assert.throws(
    () =>
      buildAutonomousRepairPublicationCoupledMaterialBundle(
        buildInput({
          sourceManifestBytes: prettyBytes(
            sourceManifest({ planC: true, valueAudit: true }),
          ),
          valueAuditBytes: null,
        }),
      ),
    /value_audit_binding_mismatch/u,
  );

  assert.throws(
    () =>
      buildAutonomousRepairPublicationCoupledMaterialBundle(
        buildInput({
          detailInventoryPaths: [],
        }),
      ),
    /detail_inventory_missing_fixture/u,
  );
});

test("derives fixture and detail mutations from authoritative pure-builder inputs", () => {
  const artifact =
    buildAutonomousRepairPublicationCoupledMaterialBundle(
      buildInput(),
    );

  const fixtures = artifact.mutations.find(
    row => row.role === "DERIVED_FIXTURES",
  );
  const detail = artifact.mutations.find(
    row => row.role === "DERIVED_DETAIL",
  );

  assert.ok(fixtures);
  assert.ok(detail);

  const fixturePayload =
    JSON.parse(decode(fixtures).toString("utf8"));
  assert.equal(fixturePayload.ok, true);
  assert.equal(fixturePayload.date, DAY);
  assert.equal(fixturePayload.count, 1);
  assert.equal(
    fixturePayload.fixtures[0].canonicalId,
    ID,
  );

  const detailPayloadDecoded =
    JSON.parse(decode(detail).toString("utf8"));
  assert.equal(
    detailPayloadDecoded.basic.canonicalId,
    ID,
  );

  assert.equal(
    artifact.producerProof.inputBindings.preserveExistingDetails,
    true,
  );
  assert.equal(
    artifact.producerProof.inputBindings.identityOverlayApplied,
    true,
  );
});

test("rejects legacy caller-supplied derived outputs instead of trusting them", () => {
  assert.throws(
    () =>
      buildAutonomousRepairPublicationCoupledMaterialBundle({
        ...buildInput(),
        fixturesOutput: {
          relativePath:
            `data/deploy-snapshots/${DAY}/fixtures.json`,
          action: "write",
          content: { forged: true },
        },
      }),
    /unsupported_input:fixturesOutput/u,
  );

  assert.throws(
    () =>
      buildAutonomousRepairPublicationCoupledMaterialBundle({
        ...buildInput(),
        detailOutputs: [],
      }),
    /unsupported_input:detailOutputs/u,
  );

  assert.throws(
    () =>
      buildAutonomousRepairPublicationCoupledMaterialBundle({
        ...buildInput(),
        completeDayDetailSet: true,
      }),
    /unsupported_input:completeDayDetailSet/u,
  );
});

test("requires the canonical-only publication universe contract", () => {
  assert.throws(
    () =>
      buildAutonomousRepairPublicationCoupledMaterialBundle(
        buildInput({
          fixtureUniverse: {
            ...fixtureUniverse(),
            source: "synthetic_test_source",
          },
        }),
      ),
    /fixture_universe_invalid/u,
  );

  assert.throws(
    () =>
      buildAutonomousRepairPublicationCoupledMaterialBundle(
        buildInput({
          fixtureUniverse: {
            ...fixtureUniverse(),
            snapshotRescuedCount: 1,
          },
        }),
      ),
    /fixture_universe_invalid/u,
  );
});

test("producer policy remains pinned to the captured LF-normalized authoritative sources", () => {
  const policy =
    AUTONOMOUS_REPAIR_PUBLICATION_PRODUCER_POLICY;

  assert.equal(
    policy.producers.fixtureUniverse.normalizedSourceSha256,
    lfNormalizedSourceSha256("./day-fixture-universe.js"),
  );
  assert.equal(policy.producers.fixtureUniverse.contractId,"canonical-publication-fixture-universe-v2");
  const deps=policy.producers.fixtureUniverse.occurrenceDependencies;
  assert.equal(deps.disposition.sourcePath,"engine-v1/core/fixture-occurrence-disposition.js");
  assert.equal(deps.disposition.normalizedSourceSha256,lfNormalizedSourceSha256("./fixture-occurrence-disposition.js"));
  assert.equal(deps.nativeReview.sourcePath,"engine-v1/core/espn-native-occurrence-review.js");
  assert.equal(deps.nativeReview.normalizedSourceSha256,lfNormalizedSourceSha256("./espn-native-occurrence-review.js"));
  assert.equal(
    policy.producers.fixtures.normalizedSourceSha256,
    lfNormalizedSourceSha256(
      "../jobs/p0c-p4-build-deploy-snapshot-fixtures.js",
    ),
  );
  assert.equal(
    policy.producers.details.normalizedSourceSha256,
    lfNormalizedSourceSha256(
      "../jobs/p0c-p4-build-deploy-snapshot-details.js",
    ),
  );
  assert.equal(
    policy.producers.manifest.normalizedSourceSha256,
    lfNormalizedSourceSha256(
      "../jobs/p0c-p4-build-deploy-snapshot-manifest.js",
    ),
  );
  assert.equal(
    policy.producers.releaseContract.normalizedSourceSha256,
    lfNormalizedSourceSha256(
      "./deploy-snapshot-release-contract.js",
    ),
  );
  assert.equal(
    policy.producers.planC.normalizedSourceSha256,
    lfNormalizedSourceSha256(
      "../value/plan-c-shadow-export.js",
    ),
  );

  const artifact =
    buildAutonomousRepairPublicationCoupledMaterialBundle(
      buildInput(),
    );
  assert.equal(
    artifact.producerProof.sourceDigestMode,
    "lf_normalized_sha256",
  );
  assert.match(
    artifact.producerProof.producerPolicyFingerprint,
    /^[0-9a-f]{64}$/u,
  );
});

test("older or altered occurrence producer policy does not validate under the new contract", () => {
  const artifact=buildAutonomousRepairPublicationCoupledMaterialBundle(buildInput());
  for(const mutate of [
    p=>{p.contractId="canonical-publication-fixture-universe-v1";p.normalizedSourceSha256="9bbc6f265d6d6cf6c1c29454339a818185dcdaf1d5775a64a63218f549eb61a3";delete p.occurrenceDependencies;},
    p=>{p.occurrenceDependencies.nativeReview.normalizedSourceSha256="0".repeat(64);}
  ]){
    const changed=structuredClone(artifact);
    mutate(changed.producerProof.producers.fixtureUniverse);
    const validation=validateAutonomousRepairPublicationCoupledMaterialBundle(changed);
    assert.equal(validation.ok,false);
    assert.ok(validation.errors.includes("producer_proof_invalid"));
  }
});

test("validator rejects content tampering and latest remains outside the bundle", () => {
  const artifact = buildAutonomousRepairPublicationCoupledMaterialBundle(
    buildInput(),
  );
  assert.equal(
    [...artifact.mutations, ...artifact.immutableBindings].some(row =>
      row.targetPath.endsWith("/latest.json"),
    ),
    false,
  );

  const tampered = structuredClone(artifact);
  tampered.mutations[0].contentBase64 = Buffer.from("{}", "utf8").toString("base64");
  const validation = validateAutonomousRepairPublicationCoupledMaterialBundle(
    tampered,
  );
  assert.equal(validation.ok, false);
  assert.ok(validation.errors.includes("mutation_material_invalid"));

  const producerTampered = structuredClone(artifact);
  producerTampered.producerProof.inputBindings.fixtureUniverseSha256 =
    "0".repeat(64);
  const producerValidation =
    validateAutonomousRepairPublicationCoupledMaterialBundle(
      producerTampered,
    );
  assert.equal(producerValidation.ok, false);
  assert.ok(
    producerValidation.errors.includes(
      "bundle_fingerprint_mismatch",
    ),
  );
});


test("isolation publication preservation binds prior fixture, detail and Value bytes",()=>{
 const fixture=fixtureRow(),detail=detailPayload(),priorFixturesBytes=prettyBytes({date:DAY,fixtures:[fixture]});
 const detailBytes=prettyBytes(detail),value=valueBytes();
 const manifest=sourceManifest({planC:false});
 const hash=b=>createHash("sha256").update(b).digest("hex");
 manifest.fileHashes["fixtures.json"]=hash(priorFixturesBytes);
 manifest.fileHashes["value.json"]=hash(value);
 manifest.details=[{file:ID+".json",bytes:detailBytes.length,sha256:hash(detailBytes)}];
 manifest.hash=computeDeploySnapshotManifestHash(manifest);
 const path=detailInventory()[0];
 const input={dayKey:DAY,fixtureUniverse:{...fixtureUniverse(),source:"canonical_with_isolated_runtime_overlay",
  exactProviderIsolation:{status:"DOWNSTREAM_ISOLATED_READ_ONLY",heldCanonicalIds:[ID],eligibleCanonicalIds:[],
   authority:{valueWrite:false,detailsWrite:false,publication:false}}},
  fixturesDocument:{fixtures:[fixture]},detailOutputs:[{relativePath:path,action:"write",content:detail}],
  existingDeployDetails:[detailRecord(path,detail)],sourceManifest:manifest,priorFixturesBytes,valueBytes:value,valueAuditBytes:null};
 assert.equal(assertIsolatedPublicationPreservation(input).ok,true);
 assert.throws(()=>assertIsolatedPublicationPreservation({...input,fixturesDocument:{fixtures:[{...fixture,status:"FT"}]}}),/held_fixture_changed/);
 assert.throws(()=>assertIsolatedPublicationPreservation({...input,detailOutputs:[{relativePath:path,action:"delete"}]}),/held_detail_missing/);
 assert.throws(()=>assertIsolatedPublicationPreservation({...input,detailOutputs:[{relativePath:path,action:"write",content:{...detail,other:true}}]}),/held_detail_changed/);
 assert.throws(()=>assertIsolatedPublicationPreservation({...input,valueBytes:Buffer.from("{}")}),/baseline_hash_mismatch:value.json/);
 assert.throws(()=>assertIsolatedPublicationPreservation({...input,priorFixturesBytes:Buffer.from("{}")}),/baseline_hash_mismatch:fixtures.json/);
});


test("materializer routes isolated candidates through preservation and returns only a non-executable preview",()=>{
 const fixture=fixtureRow(),detail=detailPayload(),priorFixturesBytes=prettyBytes({date:DAY,fixtures:[fixture]});
 const detailBytes=prettyBytes(detail),value=valueBytes();
 const manifest=sourceManifest({planC:false});
 const hash=b=>createHash("sha256").update(b).digest("hex");
 manifest.fileHashes["fixtures.json"]=hash(priorFixturesBytes);
 manifest.fileHashes["value.json"]=hash(value);
 manifest.details=[{file:ID+".json",bytes:detailBytes.length,sha256:hash(detailBytes)}];
 manifest.hash=computeDeploySnapshotManifestHash(manifest);
 const path=detailInventory()[0];
 const input=buildInput({sourceManifestBytes:prettyBytes(manifest),planCSourceMissing:false,
  fixtureUniverse:{...fixtureUniverse(),source:"canonical_with_isolated_runtime_overlay",
  exactProviderIsolation:{status:"DOWNSTREAM_ISOLATED_READ_ONLY",heldCanonicalIds:[ID],eligibleCanonicalIds:[],
   authority:{valueWrite:false,detailsWrite:false,publication:false}}},
  existingDeployDetails:[detailRecord(path,detail)],isolatedPreview:true,priorFixturesBytes});
 const result=buildAutonomousRepairPublicationCoupledMaterialBundle(input);
 assert.equal(result.status,"ISOLATED_PUBLICATION_PREVIEW_PASS");
 assert.equal(result.authority.publication,false);
 assert.equal(result.mutations,undefined);
 assert.equal(validateAutonomousRepairPublicationCoupledMaterialBundle(result).ok,false);
 assert.throws(()=>buildAutonomousRepairPublicationCoupledMaterialBundle({...input,isolatedPreview:false}),/preview_admission_required/);
 assert.throws(()=>buildAutonomousRepairPublicationCoupledMaterialBundle({...input,valueBytes:Buffer.from("{}")}),/baseline_hash_mismatch:value.json/);
 assert.throws(()=>buildAutonomousRepairPublicationCoupledMaterialBundle({...input,fixturesAll:{matches:[{...fixture,providerRound:{verified:true,roundNumber:7}}]}}),/held_fixture_changed/);
});


test("isolated preview freezes the manifest-bound Plan C pair without regenerating it",()=>{
 const fixture=fixtureRow(),detail=detailPayload(),priorFixturesBytes=prettyBytes({date:DAY,fixtures:[fixture]});
 const detailBytes=prettyBytes(detail),value=valueBytes();
 const priorPlanCBytes=validPlanCSourceBytes();
 const priorPlanCAuditBytes=prettyBytes(buildPlanCShadowExportAudit(DAY,{
  payload:JSON.parse(priorPlanCBytes.toString("utf8")),sourceFile:null,
  sourceSha256:createHash("sha256").update(priorPlanCBytes).digest("hex"),sourceMissing:false
 },BUILD_AT));
 const manifest=sourceManifest({planC:true});
 const hash=b=>createHash("sha256").update(b).digest("hex");
 for(const [name,bytes] of [["fixtures.json",priorFixturesBytes],["value.json",value],
  ["plan-c-shadow.json",priorPlanCBytes],["plan-c-shadow-audit.json",priorPlanCAuditBytes]])manifest.fileHashes[name]=hash(bytes);
 manifest.details=[{file:ID+".json",bytes:detailBytes.length,sha256:hash(detailBytes)}];
 manifest.hash=computeDeploySnapshotManifestHash(manifest);
 const path=detailInventory()[0];
 const input=buildInput({sourceManifestBytes:prettyBytes(manifest),planCSourceMissing:false,
  fixtureUniverse:{...fixtureUniverse(),source:"canonical_with_isolated_runtime_overlay",
  exactProviderIsolation:{status:"DOWNSTREAM_ISOLATED_READ_ONLY",heldCanonicalIds:[ID],eligibleCanonicalIds:[],
   authority:{valueWrite:false,detailsWrite:false,publication:false}}},
  existingDeployDetails:[detailRecord(path,detail)],isolatedPreview:true,priorFixturesBytes,priorPlanCBytes,priorPlanCAuditBytes});
 const result=buildAutonomousRepairPublicationCoupledMaterialBundle(input);
 assert.equal(result.preservation.planCPreserved,true);
 assert.equal(result.frozenPlanCSha256,hash(priorPlanCBytes));
 assert.equal(result.frozenPlanCAuditSha256,hash(priorPlanCAuditBytes));
 assert.match(result.candidateManifestSha256,/^[a-f0-9]{64}$/);
 assert.match(result.candidateManifestHash,/^[a-f0-9]{64}$/);
 const staged=stageIsolatedPublicationPreview(result);
 try{
  assert.equal(staged.authority.productionWrite,false);
  assert.equal(staged.authority.publication,false);
  assert.equal(staged.fileCount,result.candidateFiles.length);
  assert.throws(()=>stageIsolatedPublicationPreview({...result,candidateFiles:result.candidateFiles.map((row,i)=>i===0?{...row,sha256:"0".repeat(64)}:row)}),/file_digest_mismatch/);
  assert.throws(()=>stageIsolatedPublicationPreview({...result,candidateFiles:[...result.candidateFiles,{...result.candidateFiles[0],name:"../escape.json"}]}),/file_invalid/);
 }finally{rmSync(staged.directory,{recursive:true,force:true});}

 assert.equal(result.authority.publication,false);
 assert.equal(result.mutations,undefined);
 assert.throws(()=>buildAutonomousRepairPublicationCoupledMaterialBundle({...input,priorPlanCAuditBytes:null}),/baseline_hash_mismatch:plan-c-shadow-audit.json/);
 assert.throws(()=>buildAutonomousRepairPublicationCoupledMaterialBundle({...input,priorPlanCBytes:Buffer.from("{}")}),/baseline_hash_mismatch:plan-c-shadow.json/);
 assert.throws(()=>buildAutonomousRepairPublicationCoupledMaterialBundle({...input,planCSourceBytes:priorPlanCBytes}),/plan_c_regeneration_forbidden/);
 assert.throws(()=>buildAutonomousRepairPublicationCoupledMaterialBundle({...input,planCSourceMissing:true}),/plan_c_regeneration_forbidden/);
});


test("isolated publication preserves a legitimate unavailable Plan C pair and rejects forged absence or audit",()=>{
 const fixture=fixtureRow(),detail=detailPayload(),priorFixturesBytes=prettyBytes({date:DAY,fixtures:[fixture]});
 const detailBytes=prettyBytes(detail),value=valueBytes(),shadow=unavailablePlanCShadowDay(DAY);
 const audit=buildPlanCShadowExportAudit(DAY,{payload:shadow,sourceMissing:true,sourceSha256:null},BUILD_AT);
 const hash=b=>createHash("sha256").update(b).digest("hex");
 const path=detailInventory()[0];
 function inputFor(payload,auditPayload){
  const priorPlanCBytes=prettyBytes(payload),priorPlanCAuditBytes=prettyBytes(auditPayload);
  const manifest=sourceManifest({planC:true});
  for(const [name,bytes] of [["fixtures.json",priorFixturesBytes],["value.json",value],["plan-c-shadow.json",priorPlanCBytes],["plan-c-shadow-audit.json",priorPlanCAuditBytes]])manifest.fileHashes[name]=hash(bytes);
  manifest.details=[{file:ID+".json",bytes:detailBytes.length,sha256:hash(detailBytes)}];
  manifest.hash=computeDeploySnapshotManifestHash(manifest);
  return buildInput({sourceManifestBytes:prettyBytes(manifest),planCSourceMissing:false,
   fixtureUniverse:{...fixtureUniverse(),source:"canonical_with_isolated_runtime_overlay",exactProviderIsolation:{status:"DOWNSTREAM_ISOLATED_READ_ONLY",heldCanonicalIds:[ID],eligibleCanonicalIds:[],authority:{valueWrite:false,detailsWrite:false,publication:false}}},
   existingDeployDetails:[detailRecord(path,detail)],isolatedPreview:true,priorFixturesBytes,priorPlanCBytes,priorPlanCAuditBytes});
 }
 const result=buildAutonomousRepairPublicationCoupledMaterialBundle(inputFor(shadow,audit));
 assert.equal(result.frozenPlanCSha256,hash(prettyBytes(shadow)));
 assert.equal(result.frozenPlanCAuditSha256,hash(prettyBytes(audit)));
 assert.equal(result.authority.publication,false);
 assert.throws(()=>buildAutonomousRepairPublicationCoupledMaterialBundle(inputFor({...shadow,count:1},audit)),/plan_c_payload_invalid/);
 assert.throws(()=>buildAutonomousRepairPublicationCoupledMaterialBundle(inputFor({...shadow,generatedAt:BUILD_AT},audit)),/plan_c_unavailable_metadata_invalid/);
 assert.throws(()=>buildAutonomousRepairPublicationCoupledMaterialBundle(inputFor(shadow,{...audit,sourceSha256:"a".repeat(64)})),/plan_c_audit_invalid/);
 assert.throws(()=>buildAutonomousRepairPublicationCoupledMaterialBundle(inputFor(shadow,{...audit,available:true})),/plan_c_audit_invalid/);
});

test("isolated builder excludes held details from mutation and preserves exact historical bytes",()=>{
 const fixture=fixtureRow(),detail=detailPayload(),priorFixturesBytes=prettyBytes({date:DAY,fixtures:[fixture]});
 detail.basic={...detail.basic,status:"PRE",rawStatus:"STATUS_SCHEDULED",scoreHome:0,scoreAway:0,minute:null};
 detail.meta={...detail.meta,signature:JSON.stringify({status:"FT",rawStatus:"STATUS_FINAL",minute:"FT",scoreHome:4,scoreAway:0})};
 const originalBytes=prettyBytes(detail,false),value=valueBytes(),manifest=sourceManifest({planC:false});
 const hash=b=>createHash("sha256").update(b).digest("hex");
 manifest.fileHashes["fixtures.json"]=hash(priorFixturesBytes);
 manifest.fileHashes["value.json"]=hash(value);
 manifest.details=[{file:ID+".json",bytes:originalBytes.length,sha256:hash(originalBytes)}];
 manifest.hash=computeDeploySnapshotManifestHash(manifest);
 const path=detailInventory()[0];
 const input=buildInput({sourceManifestBytes:prettyBytes(manifest),planCSourceMissing:false,
  fixtureUniverse:{...fixtureUniverse(),source:"canonical_with_isolated_runtime_overlay",exactProviderIsolation:{status:"DOWNSTREAM_ISOLATED_READ_ONLY",heldCanonicalIds:[ID],eligibleCanonicalIds:[],authority:{valueWrite:false,detailsWrite:false,publication:false}}},
  existingDeployDetails:[{...detailRecord(path,detail),originalBytes}],isolatedPreview:true,priorFixturesBytes});
 const result=buildAutonomousRepairPublicationCoupledMaterialBundle(input);
 assert.equal(result.candidateFiles.find(r=>r.name==="details/"+ID+".json").sha256,hash(originalBytes));
 assert.throws(()=>buildAutonomousRepairPublicationCoupledMaterialBundle({...input,existingDeployDetails:[{...detailRecord(path,detail),originalBytes:prettyBytes({...detail,unexpected:true},false)}]}),/held_detail_source_mismatch/);
});

test("unified offline candidate uses real Git import, raw settlement replay, staged materializer and independent receiver",async()=>{
 const fs=await import("node:fs"),os=await import("node:os"),path=await import("node:path");
 const {execFileSync}=await import("node:child_process");
 const {persistIsolatedTruthCandidate}=await import("../jobs/run-isolated-truth-candidate.js");
 const {verifyIsolatedTruthCandidate,verifyUnifiedCandidateFromSource}=await import("../jobs/verify-isolated-truth-candidate.js");
 const {persistIsolatedSettlementEvidence}=await import("./isolated-settlement-persistence.js");
 const {persistUnifiedIsolatedCandidate,verifyUnifiedIsolatedCandidate}=await import("./isolated-unified-candidate.js");
 const {buildIsolatedPublicationIdentityOverlay,isolatedPublicationDisplayRows}=await import("./isolated-publication-inputs.js");
 const {getProductionIdentityResolver}=await import("./production-identity-resolver-runtime.js");
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"aiml-unified-e2e-"));
 const source=path.join(root,"source"),candidate=path.join(root,"candidate"),truthDirectory=path.join(root,"truth"),
  settlementDirectory=path.join(root,"settlement"),outputDirectory=path.join(root,"unified"),reportPath=path.join(root,"report.json");
 const cid="cid_unified_eligible_test",native="native123",kickoffUtc=DAY+"T12:00:00.000Z";
 const held={...fixtureRow(),providerIds:{flashscore:"native-held"}};
 const before={...fixtureRow(cid),providerIds:{flashscore:native},source:"flashscore",kickoffUtc};
 const final={...before,status:"FT",rawStatus:"STATUS_FINAL",minute:"FT",scoreHome:2,scoreAway:1};
 const report={schema:"ai-matchlab.exact-provider-conflict-report.v1",dayKey:DAY,status:"BLOCKED_PENDING_EVIDENCE",
  writeRequested:true,writesApplied:0,candidateWriteCount:0,runErrors:[],
  fixtureQuarantineCandidates:[{canonicalId:ID,disposition:"HOLD_FOR_INDEPENDENT_EVIDENCE",
   errors:[{canonicalId:ID,error:"independent_provider_observation_conflict",providerFixtureId:"native-held"}]}],
  authority:{canonicalIdentityMutation:false,fixtureSuppression:false,publication:false}};
 const reportBytes=prettyBytes(report),hash=b=>createHash("sha256").update(b).digest("hex");
 const git=(cwd,...args)=>execFileSync("git",args,{cwd,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
 const write=(repo,name,bytes)=>{const file=path.join(repo,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);};
 const canonicalPath="data/canonical-fixtures/"+DAY+"/test.1.json",runtimePath="data/fixtures.json";
 const snapshotPrefix="data/deploy-snapshots/"+DAY+"/";
 const priorFixturesBytes=prettyBytes({date:DAY,fixtures:[held,before]});
 const frozenValue=valueBytes(),heldDetail=detailPayload(),eligibleDetail=detailPayload(cid);
 const status={status:before.status,rawStatus:before.rawStatus,minute:before.minute,scoreHome:null,scoreAway:null};
 Object.assign(eligibleDetail.basic,status);
 eligibleDetail.meta.signature=JSON.stringify(status);
 const manifest=sourceManifest({planC:false});
 manifest.counts={...manifest.counts,fixtures:2,details:2,detailsMatchedToFixtures:2};
 manifest.fileHashes["fixtures.json"]=hash(priorFixturesBytes);
 manifest.fileHashes["value.json"]=hash(frozenValue);
 manifest.details=[{file:ID+".json",bytes:prettyBytes(heldDetail).length,sha256:hash(prettyBytes(heldDetail))},
  {file:cid+".json",bytes:prettyBytes(eligibleDetail).length,sha256:hash(prettyBytes(eligibleDetail))}];
 manifest.hash=computeDeploySnapshotManifestHash(manifest);
 const manifestBytes=prettyBytes(manifest);
 let staged;
 try{
  fs.mkdirSync(source);git(source,"init","-q");git(source,"config","user.name","Test");git(source,"config","user.email","test@invalid");
  git(source,"config","core.autocrlf","false");
  write(source,canonicalPath,prettyBytes({dayKey:DAY,leagueSlug:"test.1",fixtures:[held,before]}));
  write(source,runtimePath,prettyBytes({fixtures:[held,before]}));
  write(source,snapshotPrefix+"manifest.json",manifestBytes);write(source,snapshotPrefix+"fixtures.json",priorFixturesBytes);
  write(source,snapshotPrefix+"value.json",frozenValue);
  write(source,snapshotPrefix+"details/"+ID+".json",prettyBytes(heldDetail));
  write(source,snapshotPrefix+"details/"+cid+".json",prettyBytes(eligibleDetail));
  git(source,"add",".");git(source,"commit","-qm","base");
  const head=git(source,"rev-parse","HEAD");fs.writeFileSync(reportPath,reportBytes);
  git(source,"clone","--quiet","--no-local",source,candidate);git(candidate,"checkout","--detach",head);
  write(candidate,canonicalPath,prettyBytes({dayKey:DAY,leagueSlug:"test.1",fixtures:[held,final]}));
  const runtime={...final,matchKey:null,state:"staging",sources:{canonicalFixtures:{sourceFile:"canonical-fixtures/"+DAY+"/test.1.json",syncedAt:DAY+"T15:00:00.000Z"}},meta:{canonicalFixtureSync:true}};
  write(candidate,runtimePath,prettyBytes({fixtures:[held,runtime]}));
  const truth=persistIsolatedTruthCandidate({candidate,head,day:DAY,paths:[canonicalPath,runtimePath],reportBytes,outputDirectory:truthDirectory});
  const truthVerification=verifyIsolatedTruthCandidate({source,day:DAY,reportPath,inputDirectory:truthDirectory,executeSettlementPreview:false});
  assert.equal(truthVerification.runtimeSemantics.status,"ISOLATED_RUNTIME_SEMANTICS_VERIFIED");
  const feedBytes=Buffer.from("AA÷"+native+"¬AE÷Home¬AF÷Away¬AD÷"+Date.parse(kickoffUtc)/1000+"¬AB÷3¬AG÷2¬AH÷1");
  const feedEvidence={schema:"ai-matchlab.isolated-settlement-feed.v1",dayKey:DAY,provider:"flashscore",requestedOffset:0,
   url:"https://2.flashscore.ninja/2/x/feed/f_1_0_3_en_1",httpStatus:200,observedAt:DAY+"T15:00:00.000Z",
   bytes:feedBytes.length,sha256:hash(feedBytes),contentBase64:feedBytes.toString("base64")};
  const method="flashscore_same_day_exact_team_match";
  const payload={schema:"ai-matchlab.verified-final-result.v1",verifiedFinalTruth:true,matchId:cid,dayKey:DAY,date:DAY,leagueSlug:"test.1",
   scoreHome:2,scoreAway:1,homeScore:2,awayScore:1,scoreKey:"2-1",source:method,kickoffUtc,
   finalScore:{homeScore:2,awayScore:1,scoreKey:"2-1"},finalTruthVerdict:"verified_final_result",
   verification:{method,verdict:"verified_final_result"},settlement:{state:"verified_final_result"},sourceCount:1,independentSourceCount:1,
   sources:[{provider:"flashscore",providerMatchId:native,scoreHome:2,scoreAway:1,scoreKey:"2-1",kickoffUtc,
    home:"Home",away:"Away",finished:true,playedFinal:true,nonPlayedTerminal:false}]};
  const persistence=persistIsolatedSettlementEvidence({day:DAY,baseCommit:head,candidateCommit:truth.candidateCommit,candidateTree:truth.candidateTree,
   truthManifestSha256:truthVerification.manifestSha256,reportBytes,feedEvidence,canonicalRows:[held,final],held:[ID],
   finals:new Map([["data/final-results/"+DAY+"/"+cid+".json",prettyBytes(payload)]]),outputDirectory:settlementDirectory});
  assert.equal(persistence.admittedCount,1);
  const universe={...fixtureUniverse([held,final]),source:"canonical_with_isolated_runtime_overlay",
   exactProviderIsolation:{status:"DOWNSTREAM_ISOLATED_READ_ONLY",heldCanonicalIds:[ID],eligibleCanonicalIds:[cid],
    authority:{valueWrite:false,detailsWrite:false,publication:false}}};
  const preview=buildAutonomousRepairPublicationCoupledMaterialBundle(buildInput({
   sourceManifestBytes:manifestBytes,planCSourceMissing:false,fixtureUniverse:universe,fixturesAll:isolatedPublicationDisplayRows(universe),
   overlay:buildIsolatedPublicationIdentityOverlay(getProductionIdentityResolver()),valueBytes:frozenValue,
   detailInventoryPaths:[...detailInventory(),...detailInventory(cid)],
   sourceDetails:[],existingDeployDetails:[detailRecord(detailInventory()[0],heldDetail),detailRecord(detailInventory(cid)[0],eligibleDetail)],
   isolatedPreview:true,priorFixturesBytes}));
  staged=stageIsolatedPublicationPreview(preview);
  const verification={...truthVerification,settlement:{persistence},publicationPreview:{
   status:staged.status,manifestSha256:staged.manifestSha256,candidateCommit:truth.candidateCommit,
   settlementManifestSha256:persistence.manifestSha256}};
  const args={day:DAY,truthDirectory,settlementDirectory,publicationDirectory:staged.directory,reportBytes,verification,outputDirectory};
  const saved=persistUnifiedIsolatedCandidate(args);
  const verifyArgs={source,day:DAY,reportPath,directory:outputDirectory,expectedManifestSha256:saved.manifestSha256};
  const verified=verifyUnifiedCandidateFromSource(verifyArgs);
  assert.equal(verified.status,"ISOLATED_UNIFIED_SOURCE_REPLAY_VERIFIED");
  assert.equal(verified.admittedFinalCount,1);assert.equal(verified.protectedCount,1);
  assert.equal(verified.authority.publication,false);
  assert.equal(verifyUnifiedIsolatedCandidate(verifyArgs).fileCount,saved.fileCount);
  assert.throws(()=>verifyUnifiedIsolatedCandidate({...verifyArgs,expectedManifestSha256:"0".repeat(64)}),/unified_manifest_digest/);
  const packageFinal=path.join(outputDirectory,"settlement","finals",cid+".json"),original=fs.readFileSync(packageFinal);
  fs.appendFileSync(packageFinal," ");assert.throws(()=>verifyUnifiedCandidateFromSource(verifyArgs),/settlement_file_binding/);
  fs.writeFileSync(packageFinal,original);
  const extra=path.join(outputDirectory,"unexpected.json");fs.writeFileSync(extra,"{}");
  assert.throws(()=>verifyUnifiedCandidateFromSource(verifyArgs),/unified_inventory/);fs.unlinkSync(extra);
  assert.throws(()=>persistUnifiedIsolatedCandidate({...args,verification:{...verification,authority:{...verification.authority,publication:true}},outputDirectory:path.join(root,"bad-authority")}),/verification_binding/);
  const fixtureFile=path.join(staged.directory,"fixtures.json"),manifestFile=path.join(staged.directory,"manifest.json");
  const oldFixtureBytes=fs.readFileSync(fixtureFile),oldManifestBytes=fs.readFileSync(manifestFile);
  const badFixtures=JSON.parse(oldFixtureBytes);badFixtures.fixtures.find(row=>row.canonicalId===cid).scoreHome=9;
  const newFixtureBytes=prettyBytes(badFixtures),badManifest=JSON.parse(oldManifestBytes);
  badManifest.fileHashes["fixtures.json"]=hash(newFixtureBytes);badManifest.hash=computeDeploySnapshotManifestHash(badManifest);
  const newManifestBytes=prettyBytes(badManifest);fs.writeFileSync(fixtureFile,newFixtureBytes);fs.writeFileSync(manifestFile,newManifestBytes);
  assert.throws(()=>persistUnifiedIsolatedCandidate({...args,verification:{...verification,
   publicationPreview:{...verification.publicationPreview,manifestSha256:hash(newManifestBytes)}},outputDirectory:path.join(root,"bad-semantic")}),/settlement_publication_truth_mismatch/);
  fs.writeFileSync(fixtureFile,oldFixtureBytes);fs.writeFileSync(manifestFile,oldManifestBytes);
  assert.equal(fs.existsSync(path.join(root,"bad-semantic")),false);
  assert.equal(git(source,"rev-parse","HEAD"),head);assert.equal(git(source,"status","--porcelain"),"");
 }finally{if(staged)fs.rmSync(staged.directory,{recursive:true,force:true});fs.rmSync(root,{recursive:true,force:true});}
});
