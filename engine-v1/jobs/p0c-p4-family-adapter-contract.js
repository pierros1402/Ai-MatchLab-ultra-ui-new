export const P0C_P4_FAMILY_ADAPTER_CONTRACT_SCHEMA =
  "ai-matchlab.p0c-p4-family-adapter-contract.v1";

export const P0C_P4_FAMILY_ADAPTER_DISCOVERY_BINDING =
  Object.freeze({
    branch:
      "work/p0c-identity-duplicate-ledger-20260801",
    head:
      "bf7c9bde7f076b52cf13d59f0499480f7e738099",
    tree:
      "e356769f348e74fbd70ccc4a99d3dbaef7de2b09",
    sourcePreflightSha256:
      "57410324df20897c525af6dcb8b903b05885cd634fd9765d9aa87b26ca401291",
    wholeRepositoryDiscoverySha256:
      "62c198c177477775995c8c09eaeeedf07dfbd1223086a0dd8a3511a9809aeef3",
    inventoryPathCount: 1291,
    familyCount: 13,
    trackedPathCount: 28586,
    scannedTextSourceCount: 656,
    candidateRowCount: 332,
    uniqueCandidateFileCount: 144,
    bundledSourceFileCount: 332,
    importEdgeCount: 876,
    unresolvedRelativeImportCount: 0,
  });


export const P0C_P4_FAMILY_ADAPTER_APPLICATION_BINDING_V2 =
  Object.freeze({
    schema:
      "ai-matchlab.p0c-p4-family-adapter-application-binding.v2",
    branch:
      "work/p0c-identity-duplicate-ledger-20260801",
    sourceHead:
      "20317c767ab10bae13f3bca42671fa490406334c",
    sourceTree:
      "177c1ef6d7db783ced93a15257bdc181c063b7f2",
    authoritativeCanonicalResultSha256:
      "3fd00f8e59343765bab48ae750854692b84863e6b374ec94936dcc9e63bef11f",
    originalInventoryPathCount: 1291,
    originalInventorySha256:
      "6e4bcb5209ed8e5e49b55c809cbf0d53617ad4971bec73f56d4f7cf37b66d5cc",
    applicationInventoryPath:
      "engine-v1/contracts/p0c-p4-normalized-inventory.v2.jsonl",
    applicationInventoryPathCount: 1294,
    applicationInventorySha256:
      "acac6db0c2b928dff8700d76448838d3138b0acb7734cc6dc72a282d879c41ef",
    addedRetainedDetailCreatePaths: Object.freeze([
      "data/deploy-snapshots/2026-07-29/details/cid_uefachampions_crvenazvezdasrb_larnenir_20260729.json",
      "data/deploy-snapshots/2026-07-29/details/cid_uefachampions_univcraiovarou_levskisofiabul_20260729.json",
      "data/deploy-snapshots/2026-08-01/details/cid_arg2_colegiales_gimnasiajujuy_20260801.json",
    ]),
    externalCompositionManifestSha256:
      "e8a78e16de4dfd90a210532570a4b3791f4858b13016dce5c465ec6f8b0793ea",
    externalApplicationGatePackageSha256:
      "30d21472e68dd782ed68970813b11cc52a0393b200ccb62c007cc3f2550186b7",
    expectedWriteCount: 1128,
    expectedDeleteCount: 166,
    expectedIdentityDetailDeleteCount: 41,
    expectedCanonicalStaleDetailDeleteCount: 10,
    expectedH2HStaleDeleteCount: 115,
    repositoryApplicationAuthorized: false,
    commitAuthorized: false,
    pushAuthorized: false,
    workflowAuthorized: false,
    deployAuthorized: false,
  });

const SOURCE_BINDINGS = Object.freeze({
  compositionApplicationInventoryV2: Object.freeze({
    path:
      "engine-v1/contracts/p0c-p4-normalized-inventory.v2.jsonl",
    sha256:
      "acac6db0c2b928dff8700d76448838d3138b0acb7734cc6dc72a282d879c41ef",
    exports: Object.freeze([]),
  }),
  identitySafeCompositionLoaders: Object.freeze({
    path:
      "engine-v1/jobs/p0c-p4-identity-safe-composition-loaders.js",
    sha256:
      "f5d7dc5f9d573ae73320eda665449d35852ca5cc182043a3bfde6dbc05e09d7a",
    exports: Object.freeze([
      "P0C_P4_IDENTITY_SAFE_COMPOSITION_LOADERS_SCHEMA",
      "P0C_P4_CANONICAL_ALIAS_RECONCILIATION_SCHEMA",
      "P0C_P4_H2H_FIXTURE_ONLY_FALLBACK_SCHEMA",
      "p0cP4TruthVector",
      "p0cP4TruthVectorKey",
      "reconcileP0CP4CanonicalAliasGroup",
      "createP0CP4H2HFixtureIdOnlyOverlay",
    ]),
  }),
  deploySnapshotManifestPureBuilder: Object.freeze({
    path:
      "engine-v1/jobs/p0c-p4-build-deploy-snapshot-manifest.js",
    sha256:
      "031e13a57e0f142ec8c5628baeadcd9c7e4d70d6f99ac82eee0fd57895a9919c",
    exports: Object.freeze([
      "P0C_P4_DEPLOY_SNAPSHOT_MANIFEST_SCHEMA",
      "P0C_P4_DEPLOY_SNAPSHOT_MANIFEST_REQUIRED_FAMILIES",
      "buildP0CP4DeploySnapshotManifest",
    ]),
  }),
  deploySnapshotExporter: Object.freeze({
    path: "engine-v1/jobs/export-deploy-snapshot-day.js",
    sha256:
      "fd78b82e2b509811db9f93d4fb2ead0483056b2d679c4584efe26e337ebb6b4b",
    exports: Object.freeze(["exportDeploySnapshotDay"]),
  }),
  deploySnapshotFixturesPureBuilder: Object.freeze({
    path:
      "engine-v1/jobs/p0c-p4-build-deploy-snapshot-fixtures.js",
    sha256:
      "94971cf7df8ed93b0e29aa3cb4a1f7deb0c3c9321c770d7bac8bbbbc34bc34d0",
    exports: Object.freeze([
      "P0C_P4_DEPLOY_SNAPSHOT_FIXTURES_SCHEMA",
      "buildP0CP4DeploySnapshotFixtures",
      "buildP0CP4DeploySnapshotFixturesFromArtifacts",
    ]),
  }),
  detailsBuilder: Object.freeze({
    path: "engine-v1/jobs/build-details-day.js",
    sha256:
      "8122e2efea096b621a1f8e060d5c931a5dcc9925119dbddc9052044921a582ba",
    exports: Object.freeze([
      "buildDetailsDay",
      "buildDetailsForMatch",
      "ensureDetailsForFixtures",
    ]),
  }),
  deploySnapshotDetailsPureBuilder: Object.freeze({
    path:
      "engine-v1/jobs/p0c-p4-build-deploy-snapshot-details.js",
    sha256:
      "ad02d716813f046f1b8ea161a543417013db7361e709f1a60114b8fbfb5a0529",
    exports: Object.freeze([
      "P0C_P4_DEPLOY_SNAPSHOT_DETAILS_SCHEMA",
      "p0cP4DetailIdCandidates",
      "p0cP4DeployDetailOutputId",
      "p0cP4DeployDetailCanonicalBytes",
      "p0cP4DeployDetailCanonicalSha256",
      "buildP0CP4DeploySnapshotDetails",
    ]),
  }),
  fixturesAllRebuilder: Object.freeze({
    path:
      "engine-v1/jobs/rebuild-fixtures-all-from-canonical-evidence-day.js",
    sha256:
      "19772a15dfc8db2bb9c31c72bc0f1f72de2d943a8d910361a5ac2a52892e2800",
    exports: Object.freeze([
      "buildFixturesAllFromCanonicalEvidenceDay",
      "writeFixturesAllArtifact",
    ]),
  }),
  oddsSnapshotExporter: Object.freeze({
    path: "engine-v1/jobs/export-odds-snapshot-day.js",
    sha256:
      "8ebfafb7cc96fa4fde9727571cf9aaf1b94acd22628e6a95a22fa04338a71b8f",
    exports: Object.freeze(["exportOddsSnapshotDay"]),
  }),
  deploySnapshotOddsPureBuilder: Object.freeze({
    path:
      "engine-v1/jobs/p0c-p4-build-deploy-snapshot-odds.js",
    sha256:
      "15193d61b127dc4624310ff579c6d60887c4a6c48845a16763255c24030901b7",
    exports: Object.freeze([
      "P0C_P4_DEPLOY_SNAPSHOT_ODDS_SCHEMA",
      "P0C_P4_DEPLOY_SNAPSHOT_ODDS_SOURCE",
      "computeP0CP4DeploySnapshotOddsContentHash",
      "buildP0CP4DeploySnapshotOdds",
      "buildP0CP4DeploySnapshotOddsFromMatches",
    ]),
  }),
  existingValueArtifactPureBuilder: Object.freeze({
    path:
      "engine-v1/jobs/p0c-p4-build-existing-value-artifact.js",
    sha256:
      "a5185ed6635c2ac9809d801f114a7193c943fe44f417f937550f2d705da23c4c",
    exports: Object.freeze([
      "P0C_P4_EXISTING_VALUE_ARTIFACT_SCHEMA",
      "P0C_P4_VALUE_IDENTITY_OVERLAY_SCHEMA",
      "buildP0CP4ExistingValueArtifact",
    ]),
  }),
  valueRefreshPipeline: Object.freeze({
    path: "engine-v1/jobs/refresh-value-artifacts-day.js",
    sha256:
      "b66775f3a2c8b67b4abe34de708e48070e8ce6089bbc68cc40d84a9f7474dd78",
    exports: Object.freeze(["refreshValueArtifactsDay"]),
  }),
  expectedMatchRecorder: Object.freeze({
    path: "engine-v1/jobs/record-expected-day.js",
    sha256:
      "767da5b2a68d6a70f2ccaf92c13002fc4f5622963d6ed9d46e05380c6e9682e3",
    exports: Object.freeze(["recordExpectedDay"]),
  }),
  expectedMatchPureBuilder: Object.freeze({
    path:
      "engine-v1/jobs/p0c-p4-build-expected-match-view.js",
    sha256:
      "44b1f37f370ca39a344c0d844a0f2e5b2d815213e26c3c6f7007cc622e534cda",
    exports: Object.freeze([
      "P0C_P4_EXPECTED_MATCH_VIEW_SCHEMA",
      "buildP0CP4ExpectedMatchView",
      "buildP0CP4ExpectedMatchViewFromExisting",
    ]),
  }),
  h2hRebuilder: Object.freeze({
    path:
      "engine-v1/jobs/rebuild-h2h-index-from-identity-resolved-history.js",
    sha256:
      "7a775e303c719063e5df1fd95d2130b47b93d66cd8f54ebd41cce07e2398730d",
    exports: Object.freeze([
      "buildH2HArtifactsFromHistory",
      "materializeH2HArtifacts",
    ]),
  }),
  legacyFixturesRebuilder: Object.freeze({
    path:
      "engine-v1/jobs/rebuild-legacy-fixtures-aggregate-p0c.js",
    sha256:
      "7fc194e1d3f2acad0bb54ddcd44108c29255dcf5795b118579e30be21ba3441e",
    exports: Object.freeze([
      "buildLegacyFixturesAggregateP0C",
      "writeLegacyFixturesAggregate",
    ]),
  }),
  valueBuilder: Object.freeze({
    path: "engine-v1/core/build-value-day.js",
    sha256:
      "c8edd6511df2b9ecb3b1f2d4ba162f3f5ded5d069854e147d468750a37e895e7",
    exports: Object.freeze(["buildValueDay"]),
  }),
  planBBuilder: Object.freeze({
    path: "engine-v1/jobs/derive-value-from-odds.js",
    sha256:
      "47cfaedfad06c441b47ab63339bfb294a3ae62a2002732da26a8193bcf4e8958",
    exports: Object.freeze(["deriveValueFromOdds"]),
  }),
  planA2B2Builder: Object.freeze({
    path: "engine-v1/jobs/build-value-a2-b2-day.js",
    sha256:
      "10f47604ed69a709e660ad623e37e23b322150e5a69d68755bf5f190b59815d6",
    exports: Object.freeze(["buildValueA2B2Day"]),
  }),
  valueComparisonBuilder: Object.freeze({
    path:
      "engine-v1/jobs/build-value-plan-comparison-day.js",
    sha256:
      "c020dca3e0710b7487328603594832ee20ddd5203c0e1924dbeb0e8ffa906164",
    exports: Object.freeze(["buildValuePlanComparisonDay"]),
  }),
  standaloneValuePipeline: Object.freeze({
    path: "engine-v1/jobs/build-value-standalone-day.js",
    sha256:
      "510258351e532669525d7c4d49dd3b84a9898dda6c1524554f63a362096c6dfd",
    exports: Object.freeze(["runStandaloneValueDay"]),
  }),
  planAIdentityMigration: Object.freeze({
    path: "engine-v1/core/p0c-plan-a-identity-migration.js",
    sha256:
      "12fa28ceb5ab441717357a42150ded766af5f8fa51145ec21e46074a2efcc227",
    exports: Object.freeze([
      "buildPlanAIdentityOverlay",
      "writePlanAIdentityOverlay",
    ]),
  }),
  evidenceOverlay: Object.freeze({
    path:
      "engine-v1/core/production-evidence-identity-overlay.js",
    sha256:
      "11f03266f11eed19a298abce985e55d393c9b69e07475ed48f72416ef7263eff",
    exports: Object.freeze([
      "createProductionEvidenceIdentityOverlay",
      "overlayProductionEvidenceDocumentReadView",
    ]),
  }),
});

// Historical P4 discovery/application evidence remains bound to SOURCE_BINDINGS.
// This separate, explicitly selected candidate binding does not authorize historical
// P4 application, repair, publication, or retrospective prediction certification.
export const P0C_P4_V35_PRODUCER_BINDING_SCHEMA =
  "ai-matchlab.p0c-p4-v35-producer-binding.v1";
const V35_SOURCE_BINDINGS = Object.freeze({
  ...SOURCE_BINDINGS,
  valueBuilder: Object.freeze({
    ...SOURCE_BINDINGS.valueBuilder,
    sha256: "a1d19b4657f7fe95042505e7e521e0d8a989f496ecaef73f9c8eb1fff33d9fbd",
  }),
  planBBuilder: Object.freeze({
    ...SOURCE_BINDINGS.planBBuilder,
    sha256: "f2b6cd2f97da290d08c8d5f3e15e3108bcedaec1e8185c6d5f3813978f65d4f8",
  }),
});

export function getP0CP4V35ProducerBinding() {
  return Object.freeze({
    schema: P0C_P4_V35_PRODUCER_BINDING_SCHEMA,
    historicalContractSchema: P0C_P4_FAMILY_ADAPTER_CONTRACT_SCHEMA,
    sourceBindings: clone(V35_SOURCE_BINDINGS),
    repositoryApplicationAuthorized: false,
    productionAuthorized: false,
  });
}

// New source-bound candidate. Never repin the historical or previous v3.5 ledger.
export const P0C_P4_V35_CHUNKED_PRODUCER_BINDING_SCHEMA =
  "ai-matchlab.p0c-p4-v35-producer-binding.v2";
const V35_CHUNKED_SOURCE_BINDINGS = Object.freeze({
  ...V35_SOURCE_BINDINGS,
  valueBuilder: Object.freeze({...V35_SOURCE_BINDINGS.valueBuilder, sha256: "c7749ff51a1733f5fdb57d1eb97d1b564790b74cb81023b25d0cd1f6e2d9c7aa"}),
});
export function getP0CP4V35ChunkedProducerBinding() {
  return Object.freeze({...getP0CP4V35ProducerBinding(), schema: P0C_P4_V35_CHUNKED_PRODUCER_BINDING_SCHEMA, sourceBindings: clone(V35_CHUNKED_SOURCE_BINDINGS)});
}
export function validateP0CP4V35ChunkedProducerEvidence({sourceRecords} = {}) {
  return validateExactProducerEvidence(sourceRecords, V35_CHUNKED_SOURCE_BINDINGS,
    P0C_P4_V35_CHUNKED_PRODUCER_BINDING_SCHEMA, "PASS_P0C_P4_V35_CHUNKED_CANDIDATE_PRODUCER_BINDINGS");
}

// Keep previous ledgers immutable. Select this binding explicitly for routing candidates.
export const P0C_P4_V35_ROUTING_BINDING_SCHEMA = "ai-matchlab.p0c-p4-v35-producer-binding.v3";
const ROUTING_SOURCE_BINDINGS = Object.freeze({
  ...V35_CHUNKED_SOURCE_BINDINGS,
  oddsSnapshotExporter: Object.freeze({
    ...V35_CHUNKED_SOURCE_BINDINGS.oddsSnapshotExporter,
    sha256: "3105bca43685a775b034ec33974d5fdb4a00f8c83d2935fb584c3eafd025f85f"
  })
});

export function getP0CP4V35RoutingProducerBinding() {
  return Object.freeze({
    ...getP0CP4V35ChunkedProducerBinding(),
    schema: P0C_P4_V35_ROUTING_BINDING_SCHEMA,
    sourceBindings: clone(ROUTING_SOURCE_BINDINGS)
  });
}

export function validateP0CP4V35RoutingProducerEvidence({ sourceRecords } = {}) {
  return validateExactProducerEvidence(sourceRecords, ROUTING_SOURCE_BINDINGS,
    P0C_P4_V35_ROUTING_BINDING_SCHEMA, "PASS_P0C_P4_V35_ROUTING_CANDIDATE_PRODUCER_BINDINGS");
}

// Distinct V46 candidate: preserve every historical V35 ledger byte-for-byte.
// This binding is source evidence only; it does not authorize application.
export const P0C_P4_DAILY_P0_V46_BINDING_SCHEMA =
  "ai-matchlab.p0c-p4-daily-p0-v46-producer-binding.v1";
const DAILY_P0_V46_SOURCE_BINDINGS = Object.freeze({
  ...ROUTING_SOURCE_BINDINGS,
  oddsSnapshotExporter: Object.freeze({
    ...ROUTING_SOURCE_BINDINGS.oddsSnapshotExporter,
    sha256: "7ed4c9a6854399afd8108c7c9516c5a5134d764e52cd49414b71b4fcf45bb91a"
  }),
  standaloneValuePipeline: Object.freeze({
    ...ROUTING_SOURCE_BINDINGS.standaloneValuePipeline,
    sha256: "d8a392e48077158a0c50f4d7ffbe5c9170ceee8271e825f6a3d0d659950b3f26"
  })
});
export function getP0CP4DailyP0V46ProducerBinding() {
  return Object.freeze({
    ...getP0CP4V35RoutingProducerBinding(),
    schema: P0C_P4_DAILY_P0_V46_BINDING_SCHEMA,
    sourceBindings: clone(DAILY_P0_V46_SOURCE_BINDINGS),
    repositoryApplicationAuthorized: false,
    productionAuthorized: false
  });
}
export function validateP0CP4DailyP0V46ProducerEvidence({sourceRecords} = {}) {
  return validateExactProducerEvidence(sourceRecords, DAILY_P0_V46_SOURCE_BINDINGS,
    P0C_P4_DAILY_P0_V46_BINDING_SCHEMA, "PASS_P0C_P4_DAILY_P0_V46_CANDIDATE_PRODUCER_BINDINGS");
}

// Versioned candidate source evidence for the P0 alias-quarantine exporter.
// Preserve V46 source evidence without rewriting the old ledger.
export const P0C_P4_DAILY_P0_V47_BINDING_SCHEMA =
  "ai-matchlab.p0c-p4-daily-p0-v47-producer-binding.v1";
const DAILY_P0_V47_SOURCE_BINDINGS = Object.freeze({
  ...DAILY_P0_V46_SOURCE_BINDINGS,
  oddsSnapshotExporter: Object.freeze({
    ...DAILY_P0_V46_SOURCE_BINDINGS.oddsSnapshotExporter,
    sha256: "b7a1f268bb2f4f4116550317587481d5d8c6b6d51683fba6e13a1519d05a0058"
  })
});
export function getP0CP4DailyP0V47ProducerBinding() {
  return Object.freeze({
    ...getP0CP4DailyP0V46ProducerBinding(),
    schema: P0C_P4_DAILY_P0_V47_BINDING_SCHEMA,
    sourceBindings: clone(DAILY_P0_V47_SOURCE_BINDINGS),
    repositoryApplicationAuthorized: false,
    productionAuthorized: false
  });
}
export function validateP0CP4DailyP0V47ProducerEvidence({sourceRecords} = {}) {
  return validateExactProducerEvidence(sourceRecords, DAILY_P0_V47_SOURCE_BINDINGS,
    P0C_P4_DAILY_P0_V47_BINDING_SCHEMA, "PASS_P0C_P4_DAILY_P0_V47_CANDIDATE_PRODUCER_BINDINGS");
}


// V48 candidate: only the independently checked Details (#328) and H2H
// (#348) producer blobs differ from V47 at 92cf53283f91413e375731ac5115465dda8b07fe.
// This is source evidence only, not production or repository application authority.
export const P0C_P4_DAILY_P0_V48_BINDING_SCHEMA =
  "ai-matchlab.p0c-p4-daily-p0-v48-producer-binding.v1";
const DAILY_P0_V48_SOURCE_BINDINGS = Object.freeze({
  ...DAILY_P0_V47_SOURCE_BINDINGS,
  detailsBuilder: Object.freeze({
    ...DAILY_P0_V47_SOURCE_BINDINGS.detailsBuilder,
    sha256: "dccee2215f76fb3f47433a883225b91d151cd1a436f1df9a6322ea648daffdce"
  }),
  h2hRebuilder: Object.freeze({
    ...DAILY_P0_V47_SOURCE_BINDINGS.h2hRebuilder,
    sha256: "2f9b44f7349e9adb3d2543ebdffd3b91c4aa171da8fba47aaf09fe4362e4dc6d"
  })
});
export function getP0CP4DailyP0V48ProducerBinding() {
  return Object.freeze({
    ...getP0CP4DailyP0V47ProducerBinding(),
    schema: P0C_P4_DAILY_P0_V48_BINDING_SCHEMA,
    sourceBindings: clone(DAILY_P0_V48_SOURCE_BINDINGS),
    repositoryApplicationAuthorized: false,
    productionAuthorized: false
  });
}
export function validateP0CP4DailyP0V48ProducerEvidence({sourceRecords} = {}) {
  return validateExactProducerEvidence(sourceRecords, DAILY_P0_V48_SOURCE_BINDINGS,
    P0C_P4_DAILY_P0_V48_BINDING_SCHEMA, "PASS_P0C_P4_DAILY_P0_V48_CANDIDATE_PRODUCER_BINDINGS");
}

// V49 candidate: Value write ordering only; V48 remains immutable.
export const P0C_P4_DAILY_P0_V49_BINDING_SCHEMA =
  "ai-matchlab.p0c-p4-daily-p0-v49-producer-binding.v1";
const DAILY_P0_V49_SOURCE_BINDINGS = Object.freeze({
  ...DAILY_P0_V48_SOURCE_BINDINGS,
  valueBuilder: Object.freeze({
    ...DAILY_P0_V48_SOURCE_BINDINGS.valueBuilder,
    sha256: "ff2abb402e60d8a6fa034e039aefaef74dd26851f24dddbf5a7e16acb6ea941a"
  })
});
export function getP0CP4DailyP0V49ProducerBinding() {
  return Object.freeze({
    ...getP0CP4DailyP0V48ProducerBinding(),
    schema: P0C_P4_DAILY_P0_V49_BINDING_SCHEMA,
    sourceBindings: clone(DAILY_P0_V49_SOURCE_BINDINGS),
    repositoryApplicationAuthorized: false,
    productionAuthorized: false
  });
}
export function validateP0CP4DailyP0V49ProducerEvidence({sourceRecords} = {}) {
  return validateExactProducerEvidence(sourceRecords, DAILY_P0_V49_SOURCE_BINDINGS,
    P0C_P4_DAILY_P0_V49_BINDING_SCHEMA, "PASS_P0C_P4_DAILY_P0_V49_CANDIDATE_PRODUCER_BINDINGS");
}

// V50 candidate: signed Unified comparison baseline; V49 remains immutable.
export const P0C_P4_DAILY_P0_V50_BINDING_SCHEMA =
  "ai-matchlab.p0c-p4-daily-p0-v50-producer-binding.v1";
const DAILY_P0_V50_SOURCE_BINDINGS = Object.freeze({
  ...DAILY_P0_V49_SOURCE_BINDINGS,
  valueComparisonBuilder: Object.freeze({
    ...DAILY_P0_V49_SOURCE_BINDINGS.valueComparisonBuilder,
    sha256: "5c3d6c3305917107e360640151162f17ac8533740c215d4dd3beaa478a43874e"
  })
});
export function getP0CP4DailyP0V50ProducerBinding() {
  return Object.freeze({
    ...getP0CP4DailyP0V49ProducerBinding(),
    schema: P0C_P4_DAILY_P0_V50_BINDING_SCHEMA,
    sourceBindings: clone(DAILY_P0_V50_SOURCE_BINDINGS),
    repositoryApplicationAuthorized: false,
    productionAuthorized: false
  });
}
export function validateP0CP4DailyP0V50ProducerEvidence({sourceRecords} = {}) {
  return validateExactProducerEvidence(sourceRecords, DAILY_P0_V50_SOURCE_BINDINGS,
    P0C_P4_DAILY_P0_V50_BINDING_SCHEMA, "PASS_P0C_P4_DAILY_P0_V50_CANDIDATE_PRODUCER_BINDINGS");
}

// V51 candidate: bounded recovery changes exactly two producer source bindings.
 // Historical V50 and earlier bindings remain unchanged; this grants no application authority.
export const P0C_P4_DAILY_P0_V51_BINDING_SCHEMA =
  "ai-matchlab.p0c-p4-daily-p0-v51-producer-binding.v1";
const DAILY_P0_V51_SOURCE_BINDINGS = Object.freeze({
  ...DAILY_P0_V50_SOURCE_BINDINGS,
  deploySnapshotExporter: Object.freeze({
    ...DAILY_P0_V50_SOURCE_BINDINGS.deploySnapshotExporter,
    sha256: "2eb0e2d2e2e905dbbbbbb2d5196d86f360023d0344e754c8d1f9b5f662c1ef9e"
  }),
  detailsBuilder: Object.freeze({
    ...DAILY_P0_V50_SOURCE_BINDINGS.detailsBuilder,
    sha256: "2a038b4551752e126d4739e7d117b45c532f34c7e93d694704eb9308f405f953"
  })
});
export function getP0CP4DailyP0V51ProducerBinding() {
  return Object.freeze({
    ...getP0CP4DailyP0V50ProducerBinding(),
    schema: P0C_P4_DAILY_P0_V51_BINDING_SCHEMA,
    sourceBindings: clone(DAILY_P0_V51_SOURCE_BINDINGS),
    repositoryApplicationAuthorized: false,
    productionAuthorized: false
  });
}
export function validateP0CP4DailyP0V51ProducerEvidence({sourceRecords} = {}) {
  return validateExactProducerEvidence(sourceRecords, DAILY_P0_V51_SOURCE_BINDINGS,
    P0C_P4_DAILY_P0_V51_BINDING_SCHEMA, "PASS_P0C_P4_DAILY_P0_V51_CANDIDATE_PRODUCER_BINDINGS");
}

// V52 candidate: Details timing instrumentation only; V51 remains immutable.
export const P0C_P4_DAILY_P0_V52_BINDING_SCHEMA =
  "ai-matchlab.p0c-p4-daily-p0-v52-producer-binding.v1";
const DAILY_P0_V52_SOURCE_BINDINGS = Object.freeze({
  ...DAILY_P0_V51_SOURCE_BINDINGS,
  detailsBuilder: Object.freeze({
    ...DAILY_P0_V51_SOURCE_BINDINGS.detailsBuilder,
    sha256: "fdc93354dad97461a84276c8dc733bacc49488e836ea9a4a63b9914a95eb09ee"
  })
});
export function getP0CP4DailyP0V52ProducerBinding() {
  return Object.freeze({
    ...getP0CP4DailyP0V51ProducerBinding(),
    schema: P0C_P4_DAILY_P0_V52_BINDING_SCHEMA,
    sourceBindings: clone(DAILY_P0_V52_SOURCE_BINDINGS),
    repositoryApplicationAuthorized: false,
    productionAuthorized: false
  });
}
export function validateP0CP4DailyP0V52ProducerEvidence({sourceRecords} = {}) {
  return validateExactProducerEvidence(sourceRecords, DAILY_P0_V52_SOURCE_BINDINGS,
    P0C_P4_DAILY_P0_V52_BINDING_SCHEMA, "PASS_P0C_P4_DAILY_P0_V52_CANDIDATE_PRODUCER_BINDINGS");
}

const FAMILY_DESCRIPTORS = Object.freeze([
  Object.freeze({
    family: "DEPLOY_SNAPSHOT_DETAILS",
    inventoryPathCount: 631,
    pathPattern:
      "^data/deploy-snapshots/\\d{4}-\\d{2}-\\d{2}/details/[^/]+\\.json$",
    executionGroup: "DEPLOY_SNAPSHOT_BUNDLE",
    adapterState: "PURE_BUILDER_READY",
    strategy:
      "Use the P0-C deploy-snapshot details pure builder over canonical detail sources, preserved deploy details and published fixture evidence, with deletion-aware complete-family output.",
    sourceBindings: Object.freeze([
      "deploySnapshotDetailsPureBuilder",
      "detailsBuilder",
      "deploySnapshotExporter",
      "evidenceOverlay",
    ]),
  }),
  Object.freeze({
    family: "DEPLOY_SNAPSHOT_FIXTURES",
    inventoryPathCount: 61,
    pathPattern:
      "^data/deploy-snapshots/\\d{4}-\\d{2}-\\d{2}/fixtures\\.json$",
    executionGroup: "DEPLOY_SNAPSHOT_BUNDLE",
    adapterState: "PURE_BUILDER_READY",
    strategy:
      "Use the P0-C deploy-snapshot fixtures pure builder over the rebuilt fixture universe and fixtures-all display evidence.",
    sourceBindings: Object.freeze([
      "deploySnapshotFixturesPureBuilder",
      "deploySnapshotExporter",
      "fixturesAllRebuilder",
      "evidenceOverlay",
    ]),
  }),
  Object.freeze({
    family: "DEPLOY_SNAPSHOT_FIXTURES_ALL",
    inventoryPathCount: 40,
    pathPattern:
      "^data/deploy-snapshots/\\d{4}-\\d{2}-\\d{2}/fixtures-all\\.json$",
    executionGroup: "FIXTURE_FOUNDATION",
    adapterState: "PURE_BUILDER_READY",
    strategy:
      "Use the P0-C canonical-evidence in-memory rebuild and emit one artifact per inventory day.",
    sourceBindings: Object.freeze([
      "fixturesAllRebuilder",
      "identitySafeCompositionLoaders",
      "evidenceOverlay",
    ]),
  }),
  Object.freeze({
    family: "DEPLOY_SNAPSHOT_MANIFEST",
    inventoryPathCount: 15,
    pathPattern:
      "^data/deploy-snapshots/\\d{4}-\\d{2}-\\d{2}/manifest\\.json$",
    executionGroup: "DEPLOY_SNAPSHOT_BUNDLE",
    adapterState: "PURE_BUILDER_READY",
    strategy:
      "Use the P0-C pure manifest builder only after the complete fixed fixtures, details, Value and Value-audit output sets are supplied for the day; preserve source operational metadata and recompute all output-bound counts, hashes, coverage and release hash.",
    sourceBindings: Object.freeze([
      "deploySnapshotManifestPureBuilder",
      "deploySnapshotExporter",
      "evidenceOverlay",
    ]),
  }),
  Object.freeze({
    family: "DEPLOY_SNAPSHOT_ODDS",
    inventoryPathCount: 34,
    pathPattern:
      "^data/deploy-snapshots/\\d{4}-\\d{2}-\\d{2}/odds\\.json$",
    executionGroup: "ODDS_VIEW",
    adapterState: "PURE_BUILDER_READY",
    strategy:
      "Use the P0-C deploy-snapshot odds pure builder over identity-resolved odds-memory evidence with an injected deterministic build timestamp.",
    sourceBindings: Object.freeze([
      "deploySnapshotOddsPureBuilder",
      "oddsSnapshotExporter",
      "evidenceOverlay",
    ]),
  }),
  Object.freeze({
    family: "DEPLOY_SNAPSHOT_VALUE",
    inventoryPathCount: 12,
    pathPattern:
      "^data/deploy-snapshots/\\d{4}-\\d{2}-\\d{2}/value\\.json$",
    executionGroup: "VALUE_BUNDLE",
    adapterState: "PURE_BUILDER_READY",
    strategy:
      "Apply the source-bound identity overlay to the existing snapshot Value artifact without re-running model evaluation or changing pick truth.",
    sourceBindings: Object.freeze([
      "existingValueArtifactPureBuilder",
      "evidenceOverlay",
    ]),
  }),
  Object.freeze({
    family: "DEPLOY_SNAPSHOT_VALUE_AUDIT",
    inventoryPathCount: 10,
    pathPattern:
      "^data/deploy-snapshots/\\d{4}-\\d{2}-\\d{2}/value-audit\\.json$",
    executionGroup: "VALUE_BUNDLE",
    adapterState: "PURE_BUILDER_READY",
    strategy:
      "Apply the source-bound identity overlay to the existing snapshot Value audit while preserving rejection and evaluation accounting truth.",
    sourceBindings: Object.freeze([
      "existingValueArtifactPureBuilder",
      "evidenceOverlay",
    ]),
  }),
  Object.freeze({
    family: "EXPECTED_MATCH_VIEW",
    inventoryPathCount: 25,
    pathPattern:
      "^data/expected-matches/\\d{4}-\\d{2}-\\d{2}\\.json$",
    executionGroup: "EXPECTED_MATCH_PROJECTION",
    adapterState: "PURE_BUILDER_READY",
    strategy:
      "Use the P0-C expected-match in-memory builder over rebuilt fixtures-all while preserving existing record metadata.",
    sourceBindings: Object.freeze([
      "expectedMatchPureBuilder",
      "expectedMatchRecorder",
      "fixturesAllRebuilder",
    ]),
  }),
  Object.freeze({
    family: "H2H_INDEX",
    inventoryPathCount: 425,
    pathPattern:
      "^data/h2h/[^/]+\\.json$",
    executionGroup: "HISTORY_INDEX",
    adapterState: "PURE_BUILDER_READY",
    strategy:
      "Use identity-resolved history to build the complete retained H2H index in memory.",
    sourceBindings: Object.freeze([
      "h2hRebuilder",
      "identitySafeCompositionLoaders",
      "evidenceOverlay",
    ]),
  }),
  Object.freeze({
    family: "LEGACY_FIXTURES_AGGREGATE",
    inventoryPathCount: 1,
    pathPattern:
      "^data/fixtures\\.json$",
    executionGroup: "FIXTURE_FOUNDATION",
    adapterState: "PURE_BUILDER_READY",
    strategy:
      "Rebuild the legacy aggregate from canonical day partitions and the retained fixture universe.",
    sourceBindings: Object.freeze([
      "legacyFixturesRebuilder",
      "fixturesAllRebuilder",
      "evidenceOverlay",
    ]),
  }),
  Object.freeze({
    family: "VALUE_AUDIT_ARTIFACT",
    inventoryPathCount: 10,
    pathPattern:
      "^data/value/_audit/\\d{4}-\\d{2}-\\d{2}\\.json$",
    executionGroup: "VALUE_BUNDLE",
    adapterState: "PURE_BUILDER_READY",
    strategy:
      "Apply the source-bound identity overlay to the existing canonical Value audit without re-evaluating candidates or rejection gates.",
    sourceBindings: Object.freeze([
      "existingValueArtifactPureBuilder",
      "evidenceOverlay",
    ]),
  }),
  Object.freeze({
    family: "VALUE_COMPARISON",
    inventoryPathCount: 3,
    pathPattern:
      "^data/value-comparison/\\d{4}-\\d{2}-\\d{2}\\.json$",
    executionGroup: "VALUE_BUNDLE",
    adapterState: "PURE_BUILDER_READY",
    strategy:
      "Apply the source-bound identity overlay to the existing four-plan comparison after settlement truth is fixed, without recomputing plan results.",
    sourceBindings: Object.freeze([
      "existingValueArtifactPureBuilder",
      "evidenceOverlay",
    ]),
  }),
  Object.freeze({
    family: "VALUE_PLAN_ARTIFACT",
    inventoryPathCount: 27,
    pathPattern:
      "^data/value-plans/\\d{4}-\\d{2}-\\d{2}/(?:plan-a|plan-b|plan-a2|plan-a2-audit|plan-b-audit|plan-b2|plan-b2-audit)\\.json$",
    executionGroup: "VALUE_BUNDLE",
    adapterState: "PURE_BUILDER_READY",
    strategy:
      "Apply the source-bound identity overlay to existing plan and audit artifacts; preserve immutable Plan A bytes and all historic pick, score, status and settlement truth.",
    sourceBindings: Object.freeze([
      "existingValueArtifactPureBuilder",
      "evidenceOverlay",
    ]),
  }),
]);

function clean(value) {
  return String(value ?? "").trim();
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizedRelativePath(value) {
  const text = clean(value).replaceAll("\\", "/");
  if (
    !text ||
    text.startsWith("/") ||
    /^[A-Za-z]:/u.test(text) ||
    text.split("/").includes("..")
  ) {
    throw new Error("p0c_p4_adapter_contract_path_invalid");
  }
  return text;
}

function descriptorMap() {
  return new Map(
    FAMILY_DESCRIPTORS.map(row => [row.family, row]),
  );
}

function producerMap(bindings = SOURCE_BINDINGS) {
  return new Map(
    Object.values(bindings).map(row => [row.path, row]),
  );
}

export function getP0CP4FamilyAdapterContract() {
  return Object.freeze({
    schema: P0C_P4_FAMILY_ADAPTER_CONTRACT_SCHEMA,
    discoveryBinding: clone(
      P0C_P4_FAMILY_ADAPTER_DISCOVERY_BINDING,
    ),
    applicationBindingV2: clone(
      P0C_P4_FAMILY_ADAPTER_APPLICATION_BINDING_V2,
    ),
    sourceBindings: clone(SOURCE_BINDINGS),
    families: clone(FAMILY_DESCRIPTORS),
    invariants: Object.freeze({
      repositoryApplicationAuthorized: false,
      producerDiscoveryComplete: true,
      unresolvedRelativeImports: 0,
      inventoryPathCount: 1294,
      familyCount: 13,
      directArtifactEditingAuthorized: false,
    }),
  });
}

export function validateP0CP4FamilyAdapterInventory({
  inventoryRows,
  expectedInventoryCount = 1294,
} = {}) {
  if (!Array.isArray(inventoryRows)) {
    throw new Error("p0c_p4_adapter_contract_inventory_required");
  }
  if (inventoryRows.length !== expectedInventoryCount) {
    throw new Error(
      `p0c_p4_adapter_contract_inventory_count_mismatch:${inventoryRows.length}:${expectedInventoryCount}`,
    );
  }

  const descriptors = descriptorMap();
  const paths = new Set();
  const counts = new Map();

  for (let index = 0; index < inventoryRows.length; index++) {
    const row = inventoryRows[index];
    if (!row || typeof row !== "object") {
      throw new Error(
        `p0c_p4_adapter_contract_inventory_row_invalid:${index}`,
      );
    }

    const relativePath = normalizedRelativePath(row.file);
    const family = clean(row.rebuildFamily);
    const descriptor = descriptors.get(family);

    if (!descriptor) {
      throw new Error(
        `p0c_p4_adapter_contract_family_unknown:${family || "missing"}`,
      );
    }
    if (clean(row.phase) !== "P4_DERIVED_REBUILD") {
      throw new Error(
        `p0c_p4_adapter_contract_phase_invalid:${relativePath}`,
      );
    }
    if (
      row.rebuildRequired !== true ||
      row.directFileEditAuthorized === true ||
      row.manualEditAuthorized === true ||
      row.producerDiscoveryRequired !== true ||
      row.applicationAuthorized === true
    ) {
      throw new Error(
        `p0c_p4_adapter_contract_fail_closed_violation:${relativePath}`,
      );
    }
    if (!new RegExp(descriptor.pathPattern, "u").test(relativePath)) {
      throw new Error(
        `p0c_p4_adapter_contract_path_family_mismatch:${family}:${relativePath}`,
      );
    }
    if (paths.has(relativePath)) {
      throw new Error(
        `p0c_p4_adapter_contract_inventory_duplicate:${relativePath}`,
      );
    }

    paths.add(relativePath);
    counts.set(family, (counts.get(family) || 0) + 1);
  }

  for (const descriptor of FAMILY_DESCRIPTORS) {
    const actual = counts.get(descriptor.family) || 0;
    if (actual !== descriptor.inventoryPathCount) {
      throw new Error(
        `p0c_p4_adapter_contract_family_count_mismatch:${descriptor.family}:${actual}:${descriptor.inventoryPathCount}`,
      );
    }
  }

  return Object.freeze({
    ok: true,
    status: "PASS_P0C_P4_FAMILY_ADAPTER_INVENTORY_CONTRACT",
    schema: P0C_P4_FAMILY_ADAPTER_CONTRACT_SCHEMA,
    inventoryPathCount: paths.size,
    familyCount: counts.size,
    families: Object.freeze(
      FAMILY_DESCRIPTORS.map(descriptor => Object.freeze({
        family: descriptor.family,
        inventoryPathCount:
          counts.get(descriptor.family) || 0,
        adapterState: descriptor.adapterState,
        executionGroup: descriptor.executionGroup,
      })),
    ),
    repositoryApplicationAuthorized: false,
  });
}

export function validateP0CP4ProducerEvidence({ sourceRecords } = {}) {
  return validateExactProducerEvidence(sourceRecords, SOURCE_BINDINGS,
    P0C_P4_FAMILY_ADAPTER_CONTRACT_SCHEMA,
    "PASS_P0C_P4_FAMILY_ADAPTER_PRODUCER_BINDINGS");
}

export function validateP0CP4V35ProducerEvidence({ sourceRecords } = {}) {
  return validateExactProducerEvidence(sourceRecords, V35_SOURCE_BINDINGS,
    P0C_P4_V35_PRODUCER_BINDING_SCHEMA,
    "PASS_P0C_P4_V35_CANDIDATE_PRODUCER_BINDINGS");
}

function validateExactProducerEvidence(sourceRecords, bindings, schema, status) {
  if (!Array.isArray(sourceRecords)) {
    throw new Error(
      "p0c_p4_adapter_contract_source_records_required",
    );
  }

  const expected = producerMap(bindings);
  const observed = new Map();

  for (const row of sourceRecords) {
    if (!row || typeof row !== "object") {
      throw new Error(
        "p0c_p4_adapter_contract_source_record_invalid",
      );
    }
    const relativePath = normalizedRelativePath(row.path);
    const sha256 = clean(row.sha256).toLowerCase();

    if (!/^[a-f0-9]{64}$/u.test(sha256)) {
      throw new Error(
        `p0c_p4_adapter_contract_source_hash_invalid:${relativePath}`,
      );
    }
    if (observed.has(relativePath)) {
      throw new Error(
        `p0c_p4_adapter_contract_source_record_duplicate:${relativePath}`,
      );
    }
    observed.set(relativePath, sha256);
  }

  for (const [relativePath, binding] of expected) {
    const actual = observed.get(relativePath);
    if (!actual) {
      throw new Error(
        `p0c_p4_adapter_contract_source_missing:${relativePath}`,
      );
    }
    if (actual !== binding.sha256) {
      throw new Error(
        `p0c_p4_adapter_contract_source_hash_mismatch:${relativePath}`,
      );
    }
  }

  return Object.freeze({
    ok: true,
    status,
    schema,
    requiredSourceCount: expected.size,
    observedSourceCount: observed.size,
    repositoryApplicationAuthorized: false,
  });
}

export function buildP0CP4FamilyRunnerRegistry({
  implementations,
} = {}) {
  if (
    !implementations ||
    typeof implementations !== "object" ||
    Array.isArray(implementations)
  ) {
    throw new Error(
      "p0c_p4_adapter_contract_implementations_required",
    );
  }

  const descriptors = descriptorMap();
  const supplied = Object.keys(implementations).sort();
  const expected = [...descriptors.keys()].sort();

  for (const family of supplied) {
    if (!descriptors.has(family)) {
      throw new Error(
        `p0c_p4_adapter_contract_implementation_unknown:${family}`,
      );
    }
  }

  for (const family of expected) {
    if (typeof implementations[family] !== "function") {
      throw new Error(
        `p0c_p4_adapter_contract_implementation_missing:${family}`,
      );
    }
  }

  const registry = Object.fromEntries(
    expected.map(family => [
      family,
      implementations[family],
    ]),
  );

  return Object.freeze({
    schema: P0C_P4_FAMILY_ADAPTER_CONTRACT_SCHEMA,
    familyCount: expected.length,
    familyRunners: Object.freeze(registry),
    repositoryApplicationAuthorized: false,
  });
}
