// Read-only conservative admission for skipping an already completed daily build.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {validateDeploySnapshotManifest,canonicalFileSha256,canonicalFileBytes} from "../core/deploy-snapshot-release-contract.js";

export function checkCompleteDailyPublication(root,day){
  const errors=[];
  try {
    if(typeof day!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(day)||new Date(day+"T00:00:00Z").toISOString().slice(0,10)!==day) throw Error("invalid_day");
    const dir=path.join(root,"data","deploy-snapshots",day);
    const read=p=>JSON.parse(fs.readFileSync(p,"utf8"));
    const latest=read(path.join(root,"data","deploy-snapshots","latest.json"));
    const manifest=read(path.join(dir,"manifest.json"));
    const validation=validateDeploySnapshotManifest(manifest,day);
    errors.push(...validation.errors);
    if(latest.ok!==true||latest.date!==day||latest.hash!==manifest.hash) errors.push("latest_binding_invalid");
    if(manifest.valueGate?.ok!==true||manifest.valueGate?.dayBound!==true||manifest.valueGate?.canonicalSourceBound!==true) errors.push("value_not_qualified");
    if(manifest.version!=="deploy-snapshot-v2") errors.push("manifest_version_unqualified");
    const counts=manifest.counts||{};
    if(!Number.isSafeInteger(counts.fixtures)||counts.fixtures<1||counts.details!==counts.fixtures||counts.detailsMatchedToFixtures!==counts.fixtures||counts.detailsMissingForFixtures!==0) errors.push("details_coverage_incomplete");
    for(const [name,hash] of Object.entries(manifest.fileHashes||{})){
      if(!/^[A-Za-z0-9._~-]+\.json$/.test(name)||name.includes("..")) continue;
      const file=path.join(dir,name);
      if(!fs.lstatSync(file).isFile()||canonicalFileSha256(file)!==hash) errors.push("artifact_mismatch:"+name);
    }
    const names=fs.readdirSync(path.join(dir,"details")).filter(x=>x.endsWith(".json")).sort();
    if(JSON.stringify(names)!==JSON.stringify(validation.detailFiles)) errors.push("detail_inventory_mismatch");
    for(const row of manifest.details||[]){
      if(!validation.detailFiles.includes(row.file)) continue;
      const file=path.join(dir,"details",row.file);
      if(!fs.lstatSync(file).isFile()||canonicalFileSha256(file)!==row.sha256||canonicalFileBytes(file)!==row.bytes) errors.push("detail_mismatch:"+row.file);
    }
    const report=read(path.join(root,"data","build-reports",day+".json"));
    if(!report||typeof report!=="object"||Array.isArray(report)||report.schema!=="ai-matchlab.day-build-report.v1"||report.dayKey!==day) errors.push("build_report_invalid");
    if(report?.ok!==true||report?.clean!==true||!Array.isArray(report?.hardFailures)||report.hardFailures.length!==0) errors.push("build_report_not_clean");
    if(report?.freshness?.ok!==true||report?.invariant?.ok!==true||report?.invariant?.blocked!==0||report?.value?.gateOk!==true) errors.push("build_report_gates_not_ok");
    if(report?.universe?.canonical!==manifest.canonicalFixtureCount||report?.universe?.published!==counts.fixtures||report?.universe?.details!==counts.details) errors.push("build_report_universe_mismatch");
    // Still advisory: report and manifest are not yet bound by a release receipt.
  } catch(error){errors.push(String(error.message||error));}
  return {day,artifactChecksPassed:errors.length===0,errors,skipAuthorized:false,publicationAuthorized:false};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const result=checkCompleteDailyPublication(fileURLToPath(new URL("../../",import.meta.url)),process.argv[2]);
  console.log(JSON.stringify(result,null,2));
  if(!result.artifactChecksPassed) process.exitCode=1;
}
