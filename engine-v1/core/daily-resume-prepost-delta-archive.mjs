// Isolated pre/post full-data delta archive, including ignored paths. Never
// promoted, replayed or published without separate complete base-tree contract.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {execFileSync} from "node:child_process";
import {
  inventoryDataTree,verifyDataInventory,compareDataInventories
} from "./daily-resume-complete-data-inventory.mjs";
import {evaluateStage20CapturePaths} from "./daily-resume-stage20-admission.mjs";
import {inspectStage20JournalRecord,STAGE20_JOURNAL_PREFIX} from "./daily-resume-stage20-journal-admission.mjs";
export const PREPOST_DELTA_SCHEMA="ai-matchlab.daily-stage20-prepost-delta-archive.v1";
const digest=buf=>crypto.createHash("sha256").update(buf).digest("hex");
const SHA256=/^[a-f0-9]{64}$/;
function check(ok,code){if(!ok)throw Error(code);}
function fileAt(root,rel,maxLength=511) {
  check(typeof rel==="string" && rel.startsWith("data/") &&
    rel.length<=maxLength && !rel.includes("\\") && !rel.includes("\0") &&
    rel.split("/").every(x=>x && x!=="." && x!==".."),
    "stage20_prepost_unsafe_path");
  let p=path.resolve(root);
  for(const s of rel.split("/")) {
    p=path.join(p,s);
    check(!fs.lstatSync(p).isSymbolicLink(),"stage20_prepost_symlink");
  }
  check(fs.statSync(p).isFile(),"stage20_prepost_not_file");
  return p;
}
function listFiles(root) {
  const files=[];
  function walk(dir,prefix="") {
    if(!fs.existsSync(dir))return;
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      const rel=prefix?prefix+"/"+entry.name:entry.name;
      const p=path.join(dir,entry.name);
      check(!entry.isSymbolicLink(),"stage20_prepost_archive_symlink");
      if(entry.isDirectory())walk(p,rel);
      else { check(entry.isFile(),"stage20_prepost_archive_nonfile"); files.push(rel); }
    }
  }
  walk(root);
  return files.sort();
}
function manifestBody(before,after,changes) {
  const afterBytes=new Map(after.files.map(row=>[row.path,row.bytes]));
  return {
    schema:PREPOST_DELTA_SCHEMA,dayKey:before.dayKey,
    stageId:"daily-cycle",sourceCommit:before.sourceCommit,
    beforeInventorySha256:before.manifestSha256,
    afterInventorySha256:after.manifestSha256,
    entries:changes.map(change=>({
      path:change.path,op:change.action==="delete"?"DELETE":"WRITE",
      ...(change.action!=="delete"?{
        sha256:change.afterSha256,
        bytes:afterBytes.get(change.path)
      }:{})
    })),
    completeBaseTreeIncluded:false,quiescenceAttested:false,
    replayAuthorized:false,resumeAuthorized:false,publicationAuthorized:false
  };
}
function validateInputs(before,after) {
  check(verifyDataInventory(before).ok && verifyDataInventory(after).ok,
    "stage20_prepost_inventory_not_verified");
  const delta=compareDataInventories(before,after);
  const paths=delta.changes.map(x=>x.path);
  // Count rejection must precede the path-policy gate, which independently
  // rejects oversized inventories. Otherwise count errors are misreported.
  check(delta.changes.length<=10000 && delta.changes.length>0,
    "stage20_prepost_delta_count_invalid");
  const admission=evaluateStage20CapturePaths({dayKey:before.dayKey,paths});
  check(admission.ok,"stage20_prepost_paths_not_admitted");
  const byteMap=new Map(after.files.map(r=>[r.path,r.bytes]));
  const count=delta.changes.reduce((total,item)=>total+(byteMap.get(item.path)||0),0);
  check(count<=512*1024*1024,"stage20_prepost_delta_too_large");
  return delta;
}
export function verifyPrepostDeltaArchive(archiveRoot,before,after) {
  try {
    const delta=validateInputs(before,after);
    const manifestFile=path.join(archiveRoot,"manifest.json");
    check(fs.existsSync(manifestFile) && !fs.lstatSync(manifestFile).isSymbolicLink(),
      "stage20_prepost_manifest_missing");
    const doc=JSON.parse(fs.readFileSync(manifestFile,"utf8"));
    const {evidenceSha256,...body}=doc;
    check(SHA256.test(evidenceSha256) &&
      digest(Buffer.from(JSON.stringify(body)))===evidenceSha256,
      "stage20_prepost_manifest_tampered");
    const expected=manifestBody(before,after,delta.changes);
    check(JSON.stringify(body)===JSON.stringify(expected),
      "stage20_prepost_manifest_binding_mismatch");
    const expectedFiles=[];
    let total=0;
    for(const e of doc.entries) {
      if(e.op!=="WRITE")continue;
      const bytes=fs.readFileSync(fileAt(path.join(archiveRoot,"files"),e.path));
      if(e.path.startsWith(STAGE20_JOURNAL_PREFIX))
        check(inspectStage20JournalRecord(e.path,bytes).ok,"stage20_journal_archive_content_invalid");
      total+=bytes.length;
      check(bytes.length===e.bytes && digest(bytes)===e.sha256 &&
        total<=512*1024*1024,"stage20_prepost_archive_bytes_mismatch");
      expectedFiles.push(e.path);
    }
    const found=listFiles(path.join(archiveRoot,"files"));
    check(JSON.stringify(found)===JSON.stringify(expectedFiles.sort()),
      "stage20_prepost_archive_file_set_mismatch");
    return {ok:true,evidenceSha256,entries:doc.entries.length,
      completeBaseTreeIncluded:false,replayAuthorized:false,
      resumeAuthorized:false,publicationAuthorized:false};
  }catch(e){return {ok:false,reason:e.message,replayAuthorized:false,resumeAuthorized:false,publicationAuthorized:false};}
}
export function capturePrepostDeltaToIsolatedArchive(root,archiveRoot,before,after,options={}) {
  check(options && (options.beforeFinalScan===undefined || typeof options.beforeFinalScan==="function"),
    "stage20_prepost_retest_hook_invalid");
  const delta=validateInputs(before,after);
  const head=execFileSync("git",["rev-parse","HEAD"],{cwd:root,encoding:"utf8"}).trim();
  check(head===before.sourceCommit,"stage20_prepost_head_drift");
  check(!fs.existsSync(archiveRoot),"stage20_prepost_archive_exists");
  const body=manifestBody(before,after,delta.changes);
  const manifest={...body,evidenceSha256:digest(Buffer.from(JSON.stringify(body)))};
  const parent=path.dirname(path.resolve(archiveRoot));
  fs.mkdirSync(parent,{recursive:true});
  const tmp=fs.mkdtempSync(path.join(parent,".prepost-incomplete-"));
  try {
    for(const row of manifest.entries) {
      const source=path.join(root,row.path);
      if(row.op==="DELETE"){
        check(!fs.existsSync(source),"stage20_prepost_deletion_reappeared");
        continue;
      }
      const bytes=fs.readFileSync(fileAt(root,row.path));
      if(row.path.startsWith(STAGE20_JOURNAL_PREFIX))
        check(inspectStage20JournalRecord(row.path,bytes).ok,"stage20_journal_source_content_invalid");
      check(bytes.length===row.bytes && digest(bytes)===row.sha256,
        "stage20_prepost_source_drift");
      const target=path.join(tmp,"files",row.path);
      fs.mkdirSync(path.dirname(target),{recursive:true});
      fs.writeFileSync(target,bytes,{flag:"wx",mode:0o600});
    }
    fs.writeFileSync(path.join(tmp,"manifest.json"),JSON.stringify(manifest),{flag:"wx",mode:0o600});
    const verification=verifyPrepostDeltaArchive(tmp,before,after);
    check(verification.ok,"stage20_prepost_internal_verification_failed:"+verification.reason);
    // The manifest post-scan may predate copying. Validate the ENTIRE data
    // tree again, not only modified paths: ignored/unmodified concurrent changes
    // are otherwise invisible. This remains a two-instant observation, not a
    // writer lease or monotonic filesystem transaction.
    if(options.beforeFinalScan)options.beforeFinalScan();
    const reattested=inventoryDataTree(root,after.dayKey);
    check(reattested.manifestSha256===after.manifestSha256 &&
      reattested.sourceCommit===after.sourceCommit,
      "stage20_prepost_final_tree_drift");
    fs.renameSync(tmp,archiveRoot);
    return {schema:PREPOST_DELTA_SCHEMA,
      checkpointSha256:manifest.evidenceSha256,postCaptureTreeReattested:true,
      writerQuiescenceAttested:false,added:delta.added,
      modified:delta.modified,deleted:delta.deleted,
      completeBaseTreeIncluded:false,replayAuthorized:false,
      resumeAuthorized:false,publicationAuthorized:false};
  }finally{if(fs.existsSync(tmp))fs.rmSync(tmp,{recursive:true,force:true});}
}


// Qualification-only materialization of the exact post-stage FILE tree from
// an independently supplied complete pre-stage checkout and verified delta.
// A partial/missing base, wrong source, or changed bytes cannot become a
// successful restore. Empty directories, runtime state and writer custody
// are outside the file-inventory contract. Never execute or publish here.
function canonicalDirectory(value,code) {
  check(typeof value==="string" && path.isAbsolute(value),code);
  const stat=fs.lstatSync(value);
  check(stat.isDirectory() && !stat.isSymbolicLink(),code);
  return fs.realpathSync(value);
}
function insideOrEqual(parent,child) {
  const relative=path.relative(parent,child);
  return relative==="" || (!path.isAbsolute(relative) && relative!==".." &&
    !relative.startsWith(".."+path.sep));
}
function verifyMaterializedFiles(staging,expected,codePrefix="stage20_materialized") {
  check(JSON.stringify(listFiles(staging))===JSON.stringify(expected.files.map(row=>row.path)),
    codePrefix+"_file_set_mismatch");
  const block=Buffer.allocUnsafe(1024*1024);
  for(const row of expected.files) {
    const file=fileAt(staging,row.path,700);
    const first=fs.lstatSync(file,{bigint:true});
    const fd=fs.openSync(file,fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      const opened=fs.fstatSync(fd,{bigint:true});
      check(opened.isFile() && opened.dev===first.dev && opened.ino===first.ino &&
        opened.size===BigInt(row.bytes) && opened.mtimeNs===first.mtimeNs &&
        opened.ctimeNs===first.ctimeNs,codePrefix+"_bytes_mismatch");
      const hash=crypto.createHash("sha256");
      let total=0;
      for(;;) {
        const n=fs.readSync(fd,block,0,block.length,null);
        if(n===0)break;
        total+=n;
        check(total<=row.bytes,codePrefix+"_bytes_mismatch");
        hash.update(block.subarray(0,n));
      }
      const end=fs.fstatSync(fd,{bigint:true}), named=fs.lstatSync(file,{bigint:true});
      check(total===row.bytes && hash.digest("hex")===row.sha256 &&
        end.size===opened.size && end.mtimeNs===opened.mtimeNs && end.ctimeNs===opened.ctimeNs &&
        named.isFile() && !named.isSymbolicLink() && named.dev===opened.dev &&
        named.ino===opened.ino && named.size===opened.size &&
        named.mtimeNs===opened.mtimeNs && named.ctimeNs===opened.ctimeNs,
        codePrefix+"_bytes_mismatch");
    }finally{fs.closeSync(fd);}
  }
}
export function materializePrepostDeltaForQualification(baseRoot,archiveRoot,before,after,stagingParent=os.tmpdir(),partitionLimits) {
  const base=canonicalDirectory(baseRoot,"stage20_materialization_base_invalid");
  const archive=canonicalDirectory(archiveRoot,"stage20_materialization_archive_invalid");
  const parent=canonicalDirectory(stagingParent,"stage20_materialization_parent_invalid");
  check(!insideOrEqual(base,archive) && !insideOrEqual(archive,base) &&
    !insideOrEqual(base,parent) && !insideOrEqual(archive,parent),
    "stage20_materialization_requires_external_staging");
  const changedSources=new Map();
  let archiveCheck;
  if(partitionLimits!==undefined) {
    const plan=planPrepostDeltaPartitions(before,after,partitionLimits);
    archiveCheck=verifyPartitionedPrepostDeltaArchive(archive,before,after,partitionLimits);
    check(archiveCheck.ok,"stage20_materialization_archive_denied:"+archiveCheck.reason);
    for(const part of plan.parts)for(const row of part.entries)if(row.op==="WRITE")
      changedSources.set(row.path,path.join(archive,"parts",part.id,"files"));
  } else {
    const delta=validateInputs(before,after);
    const changed=delta.changes.filter(row=>row.action!=="delete");
    const filesPath=path.join(archive,"files");
    const archiveFiles=changed.length||fs.lstatSync(filesPath,{throwIfNoEntry:false})?
      canonicalDirectory(filesPath,"stage20_materialization_archive_files_invalid"):null;
    check(!archiveFiles || archiveFiles===filesPath,
      "stage20_materialization_archive_files_invalid");
    check(JSON.stringify(fs.readdirSync(archive).sort())===JSON.stringify(archiveFiles?
      ["files","manifest.json"]:["manifest.json"]),"stage20_materialization_archive_root_file_set");
    archiveCheck=verifyPrepostDeltaArchive(archive,before,after);
    check(archiveCheck.ok,"stage20_materialization_archive_denied:"+archiveCheck.reason);
    for(const row of changed)changedSources.set(row.path,archiveFiles);
  }
  const initial=inventoryDataTree(base,before.dayKey);
  check(initial.manifestSha256===before.manifestSha256,
    "stage20_materialization_base_inventory_mismatch");
  const staging=fs.mkdtempSync(path.join(parent,"aiml-stage20-materialized-"));
  try {
    // Construct, rather than edit, the post-stage tree. Tombstones are never
    // copied; unchanged paths come from the complete verified base.
    for(const row of after.files) {
      const source=changedSources.has(row.path)?fileAt(changedSources.get(row.path),row.path):fileAt(base,row.path,700);
      const target=path.join(staging,row.path);
      fs.mkdirSync(path.dirname(target),{recursive:true});
      fs.copyFileSync(source,target,fs.constants.COPYFILE_EXCL);
    }
    verifyMaterializedFiles(staging,after);
    const finalBase=inventoryDataTree(base,before.dayKey);
    check(finalBase.manifestSha256===before.manifestSha256,
      "stage20_materialization_base_changed");
    return {schema:"ai-matchlab.daily-stage20-isolated-materialization.v1",staging,
      dayKey:before.dayKey,sourceCommit:before.sourceCommit,
      beforeInventorySha256:before.manifestSha256,afterInventorySha256:after.manifestSha256,
      checkpointSha256:archiveCheck.evidenceSha256,files:after.fileCount,bytes:after.totalBytes,
      exactPostFileTreeVerified:true,completeBaseFileTreeVerified:true,
      writerQuiescenceAttested:false,completeRunnerStateVerified:false,
      resumeAuthorized:false,publicationAuthorized:false};
  }catch(error){fs.rmSync(staging,{recursive:true,force:true});throw error;}
}


// Deterministic bounded partition planning for qualification. Each partition
// independently satisfies the existing path policy; the complete union must
// match the observed delta. The existing aggregate byte ceiling is unchanged.
// No archive creation, transport, resume or publication is authorized here.
export function planPrepostDeltaPartitions(before,after,limits) {
  check(verifyDataInventory(before).ok && verifyDataInventory(after).ok,
    "stage20_partition_inventory_not_verified");
  check(limits && typeof limits==="object" && !Array.isArray(limits) &&
    Object.keys(limits).length===2 && Object.hasOwn(limits,"maxPartitions") &&
    Object.hasOwn(limits,"maxEntriesPerPartition") && Number.isSafeInteger(limits.maxPartitions) &&
    limits.maxPartitions>=1 && limits.maxPartitions<=32 &&
    Number.isSafeInteger(limits.maxEntriesPerPartition) &&
    limits.maxEntriesPerPartition>=1 && limits.maxEntriesPerPartition<=10000,
    "stage20_partition_limits_invalid");
  const delta=compareDataInventories(before,after);
  check(delta.changes.length>0,"stage20_prepost_delta_count_invalid");
  const entries=manifestBody(before,after,delta.changes).entries;
  const totalWriteBytes=entries.reduce((sum,row)=>sum+(row.op==="WRITE"?row.bytes:0),0);
  check(totalWriteBytes<=512*1024*1024,"stage20_prepost_delta_too_large");
  const parts=[];
  for(let offset=0;offset<entries.length;offset+=limits.maxEntriesPerPartition) {
    check(parts.length<limits.maxPartitions,"stage20_partition_count_limit");
    const rows=entries.slice(offset,offset+limits.maxEntriesPerPartition);
    const admission=evaluateStage20CapturePaths({dayKey:before.dayKey,paths:rows.map(row=>row.path)});
    check(admission.ok,"stage20_prepost_paths_not_admitted");
    const writeBytes=rows.reduce((sum,row)=>sum+(row.op==="WRITE"?row.bytes:0),0);
    parts.push({id:"part-"+String(parts.length+1).padStart(4,"0"),entries:rows,
      writeBytes,entriesSha256:digest(Buffer.from(JSON.stringify(rows)))});
  }
  const body={schema:"ai-matchlab.daily-stage20-partition-plan.v1",dayKey:before.dayKey,
    sourceCommit:before.sourceCommit,beforeInventorySha256:before.manifestSha256,
    afterInventorySha256:after.manifestSha256,
    limits:{maxPartitions:limits.maxPartitions,maxEntriesPerPartition:limits.maxEntriesPerPartition,
      maxAggregateWriteBytes:512*1024*1024},changeCount:entries.length,totalWriteBytes,parts,
    captureAuthorized:false,resumeAuthorized:false,publicationAuthorized:false};
  return {...body,planSha256:digest(Buffer.from(JSON.stringify(body)))};
}


export const PARTITIONED_PREPOST_SCHEMA="ai-matchlab.daily-stage20-partitioned-prepost-archive.v2";
function partitionedManifest(plan) {
  const body={schema:PARTITIONED_PREPOST_SCHEMA,plan,
    completeBaseTreeIncluded:false,quiescenceAttested:false,
    replayAuthorized:false,resumeAuthorized:false,publicationAuthorized:false};
  return {...body,evidenceSha256:digest(Buffer.from(JSON.stringify(body)))};
}
function exactDirectoryEntries(dir,names,code) {
  const real=canonicalDirectory(dir,code);
  check(real===dir && JSON.stringify(fs.readdirSync(real).sort())===
    JSON.stringify([...names].sort()),code);
  return real;
}
export function verifyPartitionedPrepostDeltaArchive(archiveRoot,before,after,limits) {
  try {
    const plan=planPrepostDeltaPartitions(before,after,limits);
    const manifest=partitionedManifest(plan);
    const archive=canonicalDirectory(archiveRoot,"stage20_partition_archive_root_invalid");
    exactDirectoryEntries(archive,["manifest.json","parts"],"stage20_partition_archive_root_set");
    const manifestPath=path.join(archive,"manifest.json");
    const expectedBytes=Buffer.from(JSON.stringify(manifest));
    const stat=fs.lstatSync(manifestPath);
    check(stat.isFile() && !stat.isSymbolicLink() && stat.size===expectedBytes.length &&
      fs.readFileSync(manifestPath).equals(expectedBytes),"stage20_partition_manifest_mismatch");
    const partsRoot=exactDirectoryEntries(path.join(archive,"parts"),
      plan.parts.map(part=>part.id),"stage20_partition_set_mismatch");
    for(const part of plan.parts) {
      const partRoot=exactDirectoryEntries(path.join(partsRoot,part.id),["files"],
        "stage20_partition_root_set_mismatch");
      const payloadRoot=canonicalDirectory(path.join(partRoot,"files"),
        "stage20_partition_payload_root_invalid");
      check(payloadRoot===path.join(partRoot,"files"),"stage20_partition_payload_root_invalid");
      const writes=part.entries.filter(row=>row.op==="WRITE");
      verifyMaterializedFiles(payloadRoot,{files:writes},"stage20_partition_payload");
      for(const row of writes)if(row.path.startsWith(STAGE20_JOURNAL_PREFIX))
        check(inspectStage20JournalRecord(row.path,fs.readFileSync(fileAt(payloadRoot,row.path))).ok,
          "stage20_journal_archive_content_invalid");
    }
    return {ok:true,evidenceSha256:manifest.evidenceSha256,planSha256:plan.planSha256,
      entries:plan.changeCount,parts:plan.parts.length,writeBytes:plan.totalWriteBytes,
      completeBaseTreeIncluded:false,replayAuthorized:false,resumeAuthorized:false,
      publicationAuthorized:false};
  }catch(error){return {ok:false,reason:error.message,replayAuthorized:false,
    resumeAuthorized:false,publicationAuthorized:false};}
}
// Isolated physical partition archive. All-or-nothing publication of the
// local archive directory; the caller must explicitly bind partition limits.
// Does not grant production resume, remote persistence or publication.
export function capturePartitionedPrepostDeltaToIsolatedArchive(root,archiveRoot,before,after,limits,options={}) {
  check(options && (options.beforeFinalScan===undefined||typeof options.beforeFinalScan==="function"),
    "stage20_prepost_retest_hook_invalid");
  const plan=planPrepostDeltaPartitions(before,after,limits);
  const manifest=partitionedManifest(plan);
  const base=canonicalDirectory(root,"stage20_partition_source_root_invalid");
  const head=execFileSync("git",["rev-parse","HEAD"],{cwd:base,encoding:"utf8"}).trim();
  check(head===before.sourceCommit,"stage20_prepost_head_drift");
  check(typeof archiveRoot==="string" && path.isAbsolute(archiveRoot),
    "stage20_partition_destination_invalid");
  const parent=canonicalDirectory(path.dirname(archiveRoot),"stage20_partition_parent_invalid");
  const destination=path.join(parent,path.basename(archiveRoot));
  check(!insideOrEqual(base,parent) && !insideOrEqual(destination,base),
    "stage20_partition_external_archive_required");
  check(!fs.lstatSync(destination,{throwIfNoEntry:false}),"stage20_prepost_archive_exists");
  const temp=fs.mkdtempSync(path.join(parent,".prepost-partition-incomplete-"));
  try {
    for(const part of plan.parts) {
      const payloadRoot=path.join(temp,"parts",part.id,"files");
      fs.mkdirSync(payloadRoot,{recursive:true});
      for(const row of part.entries) {
        if(row.op==="DELETE") {
          check(!fs.lstatSync(path.join(base,row.path),{throwIfNoEntry:false}),
            "stage20_prepost_deletion_reappeared");
          continue;
        }
        const source=fileAt(base,row.path);
        const target=path.join(payloadRoot,row.path);
        fs.mkdirSync(path.dirname(target),{recursive:true});
        fs.copyFileSync(source,target,fs.constants.COPYFILE_EXCL);
      }
    }
    fs.writeFileSync(path.join(temp,"manifest.json"),JSON.stringify(manifest),{flag:"wx",mode:0o600});
    const verification=verifyPartitionedPrepostDeltaArchive(temp,before,after,limits);
    check(verification.ok,"stage20_partition_internal_verification_failed:"+verification.reason);
    if(options.beforeFinalScan)options.beforeFinalScan();
    const reattested=inventoryDataTree(base,after.dayKey);
    check(reattested.manifestSha256===after.manifestSha256 &&
      reattested.sourceCommit===after.sourceCommit,"stage20_prepost_final_tree_drift");
    check(!fs.lstatSync(destination,{throwIfNoEntry:false}),"stage20_prepost_archive_exists");
    fs.renameSync(temp,destination);
    return {schema:PARTITIONED_PREPOST_SCHEMA,checkpointSha256:manifest.evidenceSha256,
      planSha256:plan.planSha256,entries:plan.changeCount,parts:plan.parts.length,
      writeBytes:plan.totalWriteBytes,postCaptureTreeReattested:true,
      writerQuiescenceAttested:false,completeBaseTreeIncluded:false,
      replayAuthorized:false,resumeAuthorized:false,publicationAuthorized:false};
  }finally{if(fs.existsSync(temp))fs.rmSync(temp,{recursive:true,force:true});}
}


// Complete base payload for independent transport. Pin the inventory digest
// outside the transported directory. Qualification only; no resume grant.
export function captureCompleteBaseForQualification(root,destination,inventory) {
  check(verifyDataInventory(inventory).ok,"stage20_base_inventory_invalid");
  const base=canonicalDirectory(root,"stage20_base_root_invalid");
  check(path.isAbsolute(destination),"stage20_base_destination_invalid");
  const parent=canonicalDirectory(path.dirname(destination),"stage20_base_parent_invalid");
  const target=path.join(parent,path.basename(destination));
  check(!insideOrEqual(base,parent) && !insideOrEqual(target,base),
    "stage20_base_external_destination_required");
  check(!fs.lstatSync(target,{throwIfNoEntry:false}),"stage20_base_destination_exists");
  check(inventoryDataTree(base,inventory.dayKey).manifestSha256===inventory.manifestSha256,
    "stage20_base_source_mismatch");
  const tmp=fs.mkdtempSync(path.join(parent,".stage20-base-incomplete-"));
  try {
    const payload=path.join(tmp,"payload");
    fs.mkdirSync(payload);
    for(const row of inventory.files) {
      const out=path.join(payload,row.path);
      fs.mkdirSync(path.dirname(out),{recursive:true});
      fs.copyFileSync(fileAt(base,row.path,700),out,fs.constants.COPYFILE_EXCL);
    }
    fs.writeFileSync(path.join(tmp,"inventory.json"),JSON.stringify(inventory),{flag:"wx",mode:0o600});
    verifyCompleteBaseForQualification(tmp,inventory.manifestSha256);
    check(inventoryDataTree(base,inventory.dayKey).manifestSha256===inventory.manifestSha256,
      "stage20_base_source_drift");
    check(!fs.lstatSync(target,{throwIfNoEntry:false}),"stage20_base_destination_exists");
    fs.renameSync(tmp,target);
    return {folder:target,inventorySha256:inventory.manifestSha256,
      files:inventory.fileCount,bytes:inventory.totalBytes,resumeAuthorized:false};
  }finally{if(fs.existsSync(tmp))fs.rmSync(tmp,{recursive:true,force:true});}
}
export function verifyCompleteBaseForQualification(folder,expectedInventorySha256) {
  check(typeof expectedInventorySha256==="string" && SHA256.test(expectedInventorySha256),
    "stage20_base_external_pin_invalid");
  const root=canonicalDirectory(folder,"stage20_base_archive_invalid");
  exactDirectoryEntries(root,["inventory.json","payload"],"stage20_base_archive_set");
  const manifest=path.join(root,"inventory.json");
  const stat=fs.lstatSync(manifest);
  check(stat.isFile() && !stat.isSymbolicLink() && stat.size<=256*1024*1024,
    "stage20_base_inventory_file_invalid");
  const inventory=JSON.parse(fs.readFileSync(manifest,"utf8"));
  check(verifyDataInventory(inventory).ok && inventory.manifestSha256===expectedInventorySha256,
    "stage20_base_inventory_pin_mismatch");
  const payload=canonicalDirectory(path.join(root,"payload"),"stage20_base_payload_invalid");
  check(payload===path.join(root,"payload"),"stage20_base_payload_invalid");
  verifyMaterializedFiles(payload,inventory,"stage20_base_payload");
  return {inventory,payload,completeBaseFileTreeVerified:true,resumeAuthorized:false};
}
