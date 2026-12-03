import {isDeepStrictEqual as equal} from "node:util";
import {createHash} from "node:crypto";
import {verifyRetrospectiveSettlement} from "./isolated-retrospective-settlement.js";
import {buildAutonomousRepairPublicationCoupledMaterialBundle} from "./autonomous-repair-publication-coupled-materializer.js";
import {canonicalBufferSha256,validateDeploySnapshotManifest} from "./deploy-snapshot-release-contract.js";
import {assessDetailStatusState} from "./detail-status-sync.js";
const fail=r=>{throw Error("retrospective_publication:"+r);};
const sha=b=>createHash("sha256").update(b).digest("hex");
const digest=x=>sha(Buffer.from(JSON.stringify(x)));
const authority=()=>({productionWrite:false,publication:false,settlement:false});

export function buildRetrospectivePublication({settlementArgs,settlement,settlementManifestSha256,baseline,overlay}){
 const verified=verifyRetrospectiveSettlement({...settlementArgs,candidate:settlement,expectedManifestSha256:settlementManifestSha256});
 const day=settlementArgs.input.day,plan=settlementArgs.plan;
 if(!(baseline instanceof Map))fail("baseline_required");
 const get=name=>{const b=baseline.get(name);if(!Buffer.isBuffer(b))fail("missing:"+name);return b;};
 const json=name=>JSON.parse(get(name));
 const manifest=json("manifest.json"),prior=json("fixtures.json");
 if(manifest.version!=="deploy-snapshot-v2"||!validateDeploySnapshotManifest(manifest,day).ok||prior.date!==day||!Array.isArray(prior.fixtures))fail("invalid_baseline");
 const expected=new Set(["manifest.json",...Object.keys(manifest.fileHashes),...manifest.details.map(r=>"details/"+r.file)]);
 if(expected.size!==baseline.size||[...baseline.keys()].some(n=>!expected.has(n)))fail("baseline_inventory");
 for(const [name,hash] of Object.entries(manifest.fileHashes))if(canonicalBufferSha256(get(name))!==hash)fail("baseline_hash:"+name);
 for(const d of manifest.details){const b=get("details/"+d.file);if(canonicalBufferSha256(b)!==d.sha256||b.length!==d.bytes)fail("baseline_detail:"+d.file);}
 const canonical=new Map(settlementArgs.canonicalRows.map(r=>[r.canonicalId,r]));
 const admitted=new Set(plan.admitted.map(r=>r.canonicalId));
 const held=plan.held.concat(plan.existing).map(r=>r.canonicalId);
 if(prior.fixtures.length!==canonical.size||new Set(prior.fixtures.map(r=>r.canonicalId)).size!==canonical.size||prior.fixtures.some(r=>!canonical.has(r.canonicalId)))fail("baseline_membership");
 const runtime=new Map(settlementArgs.runtimeAfter.fixtures.filter(r=>r.dayKey===day&&admitted.has(r.canonicalId)).map(r=>[r.canonicalId,r]));
 if(runtime.size!==admitted.size)fail("runtime_membership");
 // Retain every prior public field outside the explicit status projection.
 const fixtures=prior.fixtures.map(old=>{
  if(!admitted.has(old.canonicalId))return structuredClone(old);
  const row=canonical.get(old.canonicalId),rt=runtime.get(old.canonicalId);
  if(rt.scoreHome!==row.scoreHome||rt.scoreAway!==row.scoreAway||rt.status!=="FT"||old.kickoffUtc!==row.kickoffUtc)fail("runtime_truth_mismatch");
  const next={...old};
  for(const key of ["status","statusType","rawStatus","minute","scoreHome","scoreAway","operationalState","isDisplayFinal"])next[key]=row[key];
  if(Object.hasOwn(old,"isDisplayPre"))next.isDisplayPre=false;
  if(Object.hasOwn(old,"isDisplayLive"))next.isDisplayLive=false;
  return next;
 });
 const existingDeployDetails=manifest.details.map(d=>({path:"data/deploy-snapshots/"+day+"/details/"+d.file,detail:json("details/"+d.file),originalBytes:get("details/"+d.file)}));
 const universe={source:"canonical_with_isolated_runtime_overlay",snapshotRescuedCount:0,canonicalFixtureCount:fixtures.length,fixtures,exactProviderIsolation:{status:"DOWNSTREAM_ISOLATED_READ_ONLY",heldCanonicalIds:held,eligibleCanonicalIds:[...admitted],authority:{valueWrite:false,detailsWrite:false,publication:false}}};
 const preview=buildAutonomousRepairPublicationCoupledMaterialBundle({dayKey:day,sourceManifestBytes:get("manifest.json"),fixtureUniverse:universe,fixturesAll:{matches:[]},detailInventoryPaths:existingDeployDetails.map(r=>r.path),sourceDetails:[],existingDeployDetails,preserveExistingDetails:true,overlay,valueBytes:get("value.json"),valueAuditBytes:baseline.get("value-audit.json")??null,priorFixturesBytes:get("fixtures.json"),priorPlanCBytes:baseline.get("plan-c-shadow.json")??null,priorPlanCAuditBytes:baseline.get("plan-c-shadow-audit.json")??null,isolatedPreview:true,buildTimestamp:settlementArgs.generatedAt});
 const files=new Map(preview.candidateFiles.map(r=>[r.name,Buffer.from(r.contentBase64,"base64")]));
 const published=JSON.parse(files.get("fixtures.json"));
 const byId=new Map(published.fixtures.map(r=>[r.canonicalId,r]));
 for(const old of prior.fixtures)if(!admitted.has(old.canonicalId)&&!equal(old,byId.get(old.canonicalId)))fail("held_fixture_drift");
 for(const id of held)if(!files.get("details/"+id+".json")?.equals(get("details/"+id+".json")))fail("held_detail_bytes");
 for(const name of ["value.json","value-audit.json","plan-c-shadow.json","plan-c-shadow-audit.json"])if(baseline.has(name)&&!files.get(name)?.equals(get(name)))fail("frozen_value_bytes:"+name);
 for(const final of settlement.finals){
  const row=byId.get(final.canonicalId),detail=JSON.parse(files.get("details/"+final.canonicalId+".json")),p=final.payload;
  const state=assessDetailStatusState(detail,row);
  if(row.status!=="FT"||row.scoreHome!==p.scoreHome||row.scoreAway!==p.scoreAway||detail.basic?.canonicalId!==final.canonicalId||detail.basic.status!=="FT"||detail.basic.scoreHome!==p.scoreHome||detail.basic.scoreAway!==p.scoreAway||!state.ok||state.changed)fail("publication_settlement_mismatch:"+final.canonicalId);
 }
 return {preview,receipt:{status:"RETROSPECTIVE_PUBLICATION_PREVIEW_VERIFIED",dayKey:day,settlementManifestSha256,baselineManifestSha256:sha(get("manifest.json")),candidateManifestSha256:preview.candidateManifestSha256,canonicalCount:canonical.size,finalCount:verified.finalCount,heldCount:held.length,authority:authority(),fullOperationalCoverage:false}};
}
