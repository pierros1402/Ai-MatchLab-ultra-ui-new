import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import {canonicalBufferSha256,validateDeploySnapshotManifest} from "./deploy-snapshot-release-contract.js";

const sha=b=>createHash("sha256").update(b).digest("hex");
const fail=reason=>{throw Error("isolated_publication_sandbox:"+reason);};

// This API creates a NEW private temporary directory only. No destination
// path can be supplied, no existing snapshot can be overwritten, and no
// public pointer or repository is touched.
export function stageIsolatedPublicationPreview(preview){
  if(preview?.schema!=="ai-matchlab.isolated-publication-preview.v1"||
    preview.status!=="ISOLATED_PUBLICATION_PREVIEW_PASS"||preview.ok!==true||
    preview.authority?.publication!==false||preview.authority?.filesystemWriteAuthorized!==false||
    preview.preservation?.ok!==true||!Array.isArray(preview.candidateFiles))
    fail("preview_invalid");
  const files=new Map();
  for(const row of preview.candidateFiles){
    if(typeof row?.name!=="string"||
      !/^(?:[A-Za-z0-9._~-]+\.json|details\/[A-Za-z0-9._~-]+\.json)$/u.test(row.name)||
      row.name.includes("..")||files.has(row.name)||typeof row.contentBase64!=="string")
      fail("file_invalid");
    const bytes=Buffer.from(row.contentBase64,"base64");
    if(bytes.toString("base64")!==row.contentBase64||bytes.length!==row.bytes||sha(bytes)!==row.sha256)
      fail("file_digest_mismatch");
    files.set(row.name,bytes);
  }
  const manifestBytes=files.get("manifest.json"),fixtureBytes=files.get("fixtures.json"),valueBytes=files.get("value.json");
  if(!manifestBytes||!fixtureBytes||!valueBytes||
    sha(manifestBytes)!==preview.candidateManifestSha256||
    sha(fixtureBytes)!==preview.candidateFixturesSha256||
    sha(valueBytes)!==preview.frozenValueSha256)fail("required_file_binding");
  const manifest=JSON.parse(manifestBytes.toString("utf8"));
  if(!validateDeploySnapshotManifest(manifest,preview.dayKey).ok||
    manifest.hash!==preview.candidateManifestHash)fail("manifest_invalid");
  const expected=new Set(["manifest.json"]);
  for(const [name,digest] of Object.entries(manifest.fileHashes||{})){
    if(!files.has(name)||canonicalBufferSha256(files.get(name))!==digest)fail("manifest_file_mismatch:"+name);
    expected.add(name);
  }
  for(const row of manifest.details){
    const name="details/"+row.file,bytes=files.get(name);
    if(!bytes||canonicalBufferSha256(bytes)!==row.sha256||bytes.length!==row.bytes)
      fail("manifest_detail_mismatch:"+name);
    expected.add(name);
  }
  if(expected.size!==files.size||[...files.keys()].some(n=>!expected.has(n)))
    fail("inventory_mismatch");
  for(const [name,digest] of [["plan-c-shadow.json",preview.frozenPlanCSha256],
    ["plan-c-shadow-audit.json",preview.frozenPlanCAuditSha256]]){
    if(digest===null?files.has(name):!files.has(name)||sha(files.get(name))!==digest)
      fail("frozen_plan_c_mismatch");
  }
  const fixtures=JSON.parse(fixtureBytes.toString("utf8"));
  if(fixtures.date!==preview.dayKey||!Array.isArray(fixtures.fixtures)||
    fixtures.fixtures.length!==manifest.details.length||
    fixtures.fixtures.length!==preview.fixtureCount)fail("fixture_count_mismatch");
  const ids=new Set(fixtures.fixtures.map(row=>row.canonicalId));
  if(ids.size!==fixtures.fixtures.length||manifest.details.some(row=>!ids.has(row.file.slice(0,-5))))
    fail("fixture_detail_membership_mismatch");
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"aiml-publication-preview-"));
  try{
    fs.mkdirSync(path.join(root,"details"),{mode:0o700});
    for(const [name,bytes] of files){
      const target=path.join(root,name);
      const fd=fs.openSync(target,"wx",0o600);
      try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
      if(!fs.readFileSync(target).equals(bytes))fail("readback_mismatch:"+name);
    }
    return Object.freeze({ok:true,status:"ISOLATED_PUBLICATION_SANDBOX_STAGED",
      directory:root,fileCount:files.size,manifestSha256:sha(manifestBytes),
      authority:Object.freeze({sandboxWrite:true,productionWrite:false,publication:false})});
  }catch(error){fs.rmSync(root,{recursive:true,force:true});throw error;}
}
