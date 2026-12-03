import fs from "node:fs";
import path from "node:path";
import {resolveDataPath} from "../storage/data-root.js";
import {fixturesForSnapshotDay} from "../core/day-fixture-universe.js";
import {buildAutonomousRepairPublicationCoupledMaterialBundle} from "../core/autonomous-repair-publication-coupled-materializer.js";
import {getProductionIdentityResolver} from "../core/production-identity-resolver-runtime.js";
import {stageIsolatedPublicationPreview} from "../core/isolated-publication-sandbox.js";
import {buildIsolatedPublicationIdentityOverlay,isolatedPublicationDisplayRows} from "../core/isolated-publication-inputs.js";

const [day,reportPath]=process.argv.slice(2);
if(!/^\d{4}-\d{2}-\d{2}$/u.test(day||"")||!process.env.RUNNER_TEMP||
  path.resolve(reportPath||".")!==path.resolve(process.env.RUNNER_TEMP,"exact-provider-conflict-report.json"))
  throw Error("isolated_preview_invalid_invocation");
const read=(file)=>fs.readFileSync(file);
const json=bytes=>JSON.parse(bytes.toString("utf8"));
const reportBytes=read(reportPath),report=json(reportBytes);
const root=resolveDataPath("deploy-snapshots",day);
const inputs=new Map();
const get=name=>{
  const file=path.join(root,name),bytes=read(file);
  inputs.set(file,bytes);
  return bytes;
};
const sourceManifestBytes=get("manifest.json"),manifest=json(sourceManifestBytes);
const priorFixturesBytes=get("fixtures.json"),valueBytes=get("value.json");
const valueAuditBytes=manifest.files?.valueAudit?get("value-audit.json"):null;
const priorPlanCBytes=manifest.files?.planCShadow?get("plan-c-shadow.json"):null;
const priorPlanCAuditBytes=manifest.files?.planCShadowAudit?get("plan-c-shadow-audit.json"):null;
const fixtureUniverse=fixturesForSnapshotDay(day,{exactProviderConflictReport:report,readOnlyIsolation:true});
if(!Array.isArray(manifest.details))throw Error("isolated_preview_missing_detail_inventory");
const existingDeployDetails=manifest.details.map(row=>{
  if(typeof row.file!=="string"||!/^[A-Za-z0-9._~-]+\.json$/u.test(row.file)||row.file.includes(".."))
    throw Error("isolated_preview_invalid_detail_name");
  const originalBytes=get("details/"+row.file);
  return {path:"data/deploy-snapshots/"+day+"/details/"+row.file,detail:json(originalBytes),originalBytes};
});
const detailInventoryPaths=[...new Set([...existingDeployDetails.map(row=>row.path),
  ...fixtureUniverse.fixtures.map(row=>{
    if(typeof row.canonicalId!=="string"||!/^[A-Za-z0-9._~-]+$/u.test(row.canonicalId)||row.canonicalId.includes(".."))
      throw Error("isolated_preview_invalid_fixture_id");
    return "data/deploy-snapshots/"+day+"/details/"+row.canonicalId+".json";
  })])];
const sourceDetails=[];
for(const target of detailInventoryPaths){
  const name=path.basename(target),file=resolveDataPath("details",day,name);
  if(fs.existsSync(file)){
    const bytes=read(file);inputs.set(file,bytes);
    sourceDetails.push({path:"data/details/"+day+"/"+name,detail:json(bytes)});
  }
}
// Do not perform identity rewrites in the isolated diagnostic lane.
// Production identity resolution has already been applied by the shared reader.
const overlay=buildIsolatedPublicationIdentityOverlay(getProductionIdentityResolver());
const preview=buildAutonomousRepairPublicationCoupledMaterialBundle({
  dayKey:day,sourceManifestBytes,fixtureUniverse,fixturesAll:isolatedPublicationDisplayRows(fixtureUniverse),
  detailInventoryPaths,sourceDetails,existingDeployDetails,preserveExistingDetails:true,
  overlay,valueBytes,valueAuditBytes,priorFixturesBytes,priorPlanCBytes,priorPlanCAuditBytes,
  isolatedPreview:true,buildTimestamp:new Date().toISOString()
});
for(const [file,bytes] of inputs)if(!read(file).equals(bytes))throw Error("isolated_preview_input_drift");
if(!read(reportPath).equals(reportBytes))throw Error("isolated_preview_report_drift");
const staged=stageIsolatedPublicationPreview(preview);
try{
  const output=path.join(process.env.RUNNER_TEMP,"isolated-publication-candidate");
  if(fs.existsSync(output))throw Error("isolated_preview_output_exists");
  fs.cpSync(staged.directory,output,{recursive:true,errorOnExist:true,force:false});
  console.log(JSON.stringify({status:staged.status,dayKey:day,fileCount:staged.fileCount,
    manifestSha256:staged.manifestSha256,heldCount:preview.preservation.heldCount,
    authority:staged.authority,productionPublicationHeld:true}));
}finally{fs.rmSync(staged.directory,{recursive:true,force:true});}
