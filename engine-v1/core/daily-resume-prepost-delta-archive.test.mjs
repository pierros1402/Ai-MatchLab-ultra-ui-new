import {createHash} from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {inventoryDataTree} from "./daily-resume-complete-data-inventory.mjs";
import {capturePrepostDeltaToIsolatedArchive,verifyPrepostDeltaArchive,materializePrepostDeltaForQualification,planPrepostDeltaPartitions,capturePartitionedPrepostDeltaToIsolatedArchive,verifyPartitionedPrepostDeltaArchive} from "./daily-resume-prepost-delta-archive.mjs";
const git=(root,...args)=>execFileSync("git",args,{cwd:root,encoding:"utf8"}).trim();
function fixture(fn) {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),"aiml-stage20-prepost-"));
  const repo=path.join(home,"repo");fs.mkdirSync(repo);
  try{
    git(repo,"init","-q","--initial-branch=main");
    git(repo,"config","user.name","CI fixture");
    git(repo,"config","user.email","ci@example.invalid");
    fs.mkdirSync(path.join(repo,"data/value"),{recursive:true});
    fs.writeFileSync(path.join(repo,".gitignore"),"data/value/ignored.json\n");
    fs.writeFileSync(path.join(repo,"data/value/original.json"),"{\"old\":true}\n");
    fs.writeFileSync(path.join(repo,"data/value/stable.json"),"{\"unchanged\":true}\n");
    fs.writeFileSync(path.join(repo,"data/value/ignored.json"),"{\"ignored\":1}\n");
    git(repo,"add",".gitignore","data/value/original.json");
    git(repo,"commit","-qm","initial");
    const before=inventoryDataTree(repo,"2026-11-23");
    const base=path.join(home,"base");fs.cpSync(repo,base,{recursive:true});
    fs.unlinkSync(path.join(repo,"data/value/original.json"));
    fs.writeFileSync(path.join(repo,"data/value/ignored.json"),"{\"ignored\":2}\n");
    fs.writeFileSync(path.join(repo,"data/value/new.json"),"{\"created\":true}\n");
    const after=inventoryDataTree(repo,"2026-11-23");
    fn({home,repo,base,before,after,archive:path.join(home,"archive")});
  }finally{fs.rmSync(home,{recursive:true,force:true});}
}
test("isolated archive stores tracked/ignored post-stage writes and exact tombstone",()=>fixture(f=>{
  const output=capturePrepostDeltaToIsolatedArchive(f.repo,f.archive,f.before,f.after);
  assert.deepEqual([output.added,output.modified,output.deleted],[1,1,1]);
  assert.equal(output.replayAuthorized,false);
  assert.equal(output.publicationAuthorized,false);
  const checked=verifyPrepostDeltaArchive(f.archive,f.before,f.after);
  assert.equal(checked.ok,true,checked.reason);
  assert.equal(checked.entries,3);
  assert.equal(fs.readFileSync(path.join(f.archive,"files/data/value/ignored.json"),"utf8"),"{\"ignored\":2}\n");
  const manifest=JSON.parse(fs.readFileSync(path.join(f.archive,"manifest.json"),"utf8"));
  assert.ok(manifest.entries.some(e=>e.path==="data/value/original.json"&&e.op==="DELETE"));
  assert.equal(manifest.completeBaseTreeIncluded,false);
}));
test("tampering changed bytes invalidates archive",()=>fixture(f=>{
  capturePrepostDeltaToIsolatedArchive(f.repo,f.archive,f.before,f.after);
  fs.writeFileSync(path.join(f.archive,"files/data/value/new.json"),"tampered");
  assert.match(verifyPrepostDeltaArchive(f.archive,f.before,f.after).reason,/stage20_prepost_archive_bytes_mismatch/);
}));
test("extra file in archive denies exact file-set",()=>fixture(f=>{
  capturePrepostDeltaToIsolatedArchive(f.repo,f.archive,f.before,f.after);
  fs.writeFileSync(path.join(f.archive,"files/data/value/unexpected.json"),"{}");
  assert.match(verifyPrepostDeltaArchive(f.archive,f.before,f.after).reason,/stage20_prepost_archive_file_set_mismatch/);
}));
test("source mutation after post-scan fails closed without archive",()=>fixture(f=>{
  fs.writeFileSync(path.join(f.repo,"data/value/ignored.json"),"{\"drift\":true}\n");
  assert.throws(()=>capturePrepostDeltaToIsolatedArchive(f.repo,f.archive,f.before,f.after),/stage20_prepost_source_drift/);
  assert.equal(fs.existsSync(f.archive),false);
}));
test("unapproved changed path family blocks all capture",()=>fixture(f=>{
  fs.mkdirSync(path.join(f.repo,"data/odds-memory"),{recursive:true});
  fs.writeFileSync(path.join(f.repo,"data/odds-memory/new.json"),"{}");
  const post=inventoryDataTree(f.repo,"2026-11-23");
  assert.throws(()=>capturePrepostDeltaToIsolatedArchive(f.repo,f.archive,f.before,post),/stage20_prepost_paths_not_admitted/);
  assert.equal(fs.existsSync(f.archive),false);
}));
test("duplicate archive destination refused rather than overwritten",()=>fixture(f=>{
  capturePrepostDeltaToIsolatedArchive(f.repo,f.archive,f.before,f.after);
  assert.throws(()=>capturePrepostDeltaToIsolatedArchive(f.repo,f.archive,f.before,f.after),/stage20_prepost_archive_exists/);
}));
test("tampered inventory blocks archive admission",()=>fixture(f=>{
  const corrupt=structuredClone(f.after);corrupt.files[0].sha256="f".repeat(64);
  assert.throws(()=>capturePrepostDeltaToIsolatedArchive(f.repo,f.archive,f.before,corrupt),/stage20_prepost_inventory_not_verified/);
}));

test("whole post-data tree is re-attested before archive finalization",()=>fixture(f=>{
  const x=capturePrepostDeltaToIsolatedArchive(f.repo,f.archive,f.before,f.after);
  assert.equal(x.postCaptureTreeReattested,true);
  assert.equal(x.writerQuiescenceAttested,false);
}));
test("ignored or tracked UNMODIFIED file drift during archive denies completion",()=>fixture(f=>{
  assert.throws(()=>capturePrepostDeltaToIsolatedArchive(
    f.repo,f.archive,f.before,f.after,{
      beforeFinalScan:()=>fs.writeFileSync(
        path.join(f.repo,"data/value/stable.json"),"{\"changedDuringCapture\":true}\n")
    }
  ),/stage20_prepost_final_tree_drift/);
  assert.equal(fs.existsSync(f.archive),false);
}));
test("out-of-delta new file during archive denies completion",()=>fixture(f=>{
  assert.throws(()=>capturePrepostDeltaToIsolatedArchive(
    f.repo,f.archive,f.before,f.after,{
      beforeFinalScan:()=>fs.writeFileSync(
        path.join(f.repo,"data/value/unrecorded.json"),"{}\n")
    }
  ),/stage20_prepost_final_tree_drift/);
  assert.equal(fs.existsSync(f.archive),false);
}));
test("commit source drift during final archive check denies completion",()=>fixture(f=>{
  assert.throws(()=>capturePrepostDeltaToIsolatedArchive(
    f.repo,f.archive,f.before,f.after,{
      beforeFinalScan:()=>{
        fs.writeFileSync(path.join(f.repo,"SOURCE.txt"),"new\n");
        git(f.repo,"add","SOURCE.txt");git(f.repo,"commit","-qm","drift source");
      }
    }
  ),/stage20_prepost_final_tree_drift/);
  assert.equal(fs.existsSync(f.archive),false);
}));

const materializedFolders=f=>fs.readdirSync(f.home).filter(n=>n.startsWith("aiml-stage20-materialized-"));
test("completed stage delta reconstructs exact post-file tree after original runner is lost",()=>fixture(f=>{
  const captured=capturePrepostDeltaToIsolatedArchive(f.repo,f.archive,f.before,f.after);
  fs.rmSync(f.repo,{recursive:true,force:true});
  const restored=materializePrepostDeltaForQualification(f.base,f.archive,f.before,f.after,f.home);
  assert.equal(restored.checkpointSha256,captured.checkpointSha256);
  assert.equal(restored.exactPostFileTreeVerified,true);
  assert.equal(restored.completeBaseFileTreeVerified,true);
  assert.equal(restored.completeRunnerStateVerified,false);
  assert.equal(restored.resumeAuthorized,false);
  assert.equal(restored.publicationAuthorized,false);
  assert.equal(fs.existsSync(path.join(restored.staging,"data/value/original.json")),false);
  assert.equal(fs.readFileSync(path.join(restored.staging,"data/value/ignored.json"),"utf8"),"{\"ignored\":2}\n");
  assert.equal(fs.readFileSync(path.join(restored.staging,"data/value/new.json"),"utf8"),"{\"created\":true}\n");
  assert.equal(fs.readFileSync(path.join(restored.staging,"data/value/stable.json"),"utf8"),"{\"unchanged\":true}\n");
  // Independent inventory of reconstructed file bytes, using the fixture's
  // source Git metadata solely for the test's source-bound comparison.
  fs.cpSync(path.join(f.base,".git"),path.join(restored.staging,".git"),{recursive:true});
  assert.deepEqual(inventoryDataTree(restored.staging,f.after.dayKey),f.after);
  assert.deepEqual(inventoryDataTree(f.base,f.before.dayKey),f.before);
  assert.equal(verifyPrepostDeltaArchive(f.archive,f.before,f.after).ok,true);
}));
test("materialization rejects base missing ignored pre-stage data",()=>fixture(f=>{
  capturePrepostDeltaToIsolatedArchive(f.repo,f.archive,f.before,f.after);
  fs.unlinkSync(path.join(f.base,"data/value/ignored.json"));
  assert.throws(()=>materializePrepostDeltaForQualification(f.base,f.archive,f.before,f.after,f.home),
    /stage20_materialization_base_inventory_mismatch/);
  assert.deepEqual(materializedFolders(f),[]);
}));
test("materialization rejects wrong source commit even with identical data files",()=>fixture(f=>{
  capturePrepostDeltaToIsolatedArchive(f.repo,f.archive,f.before,f.after);
  git(f.base,"commit","--allow-empty","-qm","different source");
  assert.throws(()=>materializePrepostDeltaForQualification(f.base,f.archive,f.before,f.after,f.home),
    /stage20_materialization_base_inventory_mismatch/);
  assert.deepEqual(materializedFolders(f),[]);
}));
test("materialization rejects corrupt delta before creating staging",()=>fixture(f=>{
  capturePrepostDeltaToIsolatedArchive(f.repo,f.archive,f.before,f.after);
  fs.writeFileSync(path.join(f.archive,"files/data/value/new.json"),"corrupt");
  assert.throws(()=>materializePrepostDeltaForQualification(f.base,f.archive,f.before,f.after,f.home),
    /stage20_materialization_archive_denied/);
  assert.deepEqual(materializedFolders(f),[]);
}));
test("materialization forbids staging inside the source or archive",()=>fixture(f=>{
  capturePrepostDeltaToIsolatedArchive(f.repo,f.archive,f.before,f.after);
  for(const parent of [f.base,f.archive])assert.throws(
    ()=>materializePrepostDeltaForQualification(f.base,f.archive,f.before,f.after,parent),
    /stage20_materialization_requires_external_staging/);
}));
test("materialization rejects changed copied bytes and removes incomplete staging",t=>fixture(f=>{
  capturePrepostDeltaToIsolatedArchive(f.repo,f.archive,f.before,f.after);
  const original=fs.copyFileSync;
  t.mock.method(fs,"copyFileSync",function(source,target,...args){
    original.call(this,source,target,...args);
    if(target.endsWith(path.join("data","value","stable.json")))fs.writeFileSync(target,"corrupt");
  });
  assert.throws(()=>materializePrepostDeltaForQualification(f.base,f.archive,f.before,f.after,f.home),
    /stage20_materialized_bytes_mismatch/);
  assert.deepEqual(materializedFolders(f),[]);
  assert.deepEqual(inventoryDataTree(f.base,f.before.dayKey),f.before);
}));
test("materialization detects base drift on a tombstoned path during reconstruction",t=>fixture(f=>{
  capturePrepostDeltaToIsolatedArchive(f.repo,f.archive,f.before,f.after);
  const original=fs.copyFileSync;
  t.mock.method(fs,"copyFileSync",function(source,target,...args){
    original.call(this,source,target,...args);
    if(target.endsWith(path.join("data","value","stable.json")))fs.writeFileSync(path.join(f.base,"data/value/original.json"),"drift");
  });
  assert.throws(()=>materializePrepostDeltaForQualification(f.base,f.archive,f.before,f.after,f.home),
    /stage20_materialization_base_changed/);
  assert.deepEqual(materializedFolders(f),[]);
}));


test("partition planning binds the complete delta and preserves existing byte ceiling",()=>fixture(f=>{
  const plan=planPrepostDeltaPartitions(f.before,f.after,{maxPartitions:3,maxEntriesPerPartition:1});
  assert.equal(plan.changeCount,3);
  assert.equal(plan.parts.length,3);
  assert.deepEqual(plan.parts.map(p=>p.entries.length),[1,1,1]);
  assert.equal(plan.totalWriteBytes,Buffer.byteLength("{\"ignored\":2}\n")+Buffer.byteLength("{\"created\":true}\n"));
  assert.equal(plan.limits.maxAggregateWriteBytes,512*1024*1024);
  assert.equal(plan.captureAuthorized,false);
  assert.equal(plan.resumeAuthorized,false);
  assert.deepEqual(planPrepostDeltaPartitions(f.before,f.after,{maxPartitions:3,maxEntriesPerPartition:1}),plan);
  assert.throws(()=>planPrepostDeltaPartitions(f.before,f.after,{maxPartitions:2,maxEntriesPerPartition:1}),/stage20_partition_count_limit/);
  assert.throws(()=>planPrepostDeltaPartitions(f.before,f.after,{maxPartitions:33,maxEntriesPerPartition:1}),/stage20_partition_limits_invalid/);
  assert.throws(()=>planPrepostDeltaPartitions(f.before,f.after,{maxPartitions:2,maxEntriesPerPartition:10001}),/stage20_partition_limits_invalid/);
}));
test("forbidden path in a later partition denies the entire checkpoint plan",()=>fixture(f=>{
  fs.mkdirSync(path.join(f.repo,"data/zzz-unapproved"),{recursive:true});
  fs.writeFileSync(path.join(f.repo,"data/zzz-unapproved/new.json"),"{}");
  const after=inventoryDataTree(f.repo,f.after.dayKey);
  assert.throws(()=>planPrepostDeltaPartitions(f.before,after,{maxPartitions:4,maxEntriesPerPartition:1}),/stage20_prepost_paths_not_admitted/);
}));


test("partitioned archive restores complete file tree after original runner is lost",()=>fixture(f=>{
  const limits={maxPartitions:3,maxEntriesPerPartition:1};
  const receipt=capturePartitionedPrepostDeltaToIsolatedArchive(f.repo,f.archive,f.before,f.after,limits);
  assert.equal(receipt.parts,3);
  assert.equal(receipt.entries,3);
  const proof=verifyPartitionedPrepostDeltaArchive(f.archive,f.before,f.after,limits);
  assert.equal(proof.ok,true,proof.reason);
  assert.equal(proof.evidenceSha256,receipt.checkpointSha256);
  fs.rmSync(f.repo,{recursive:true,force:true});
  const restored=materializePrepostDeltaForQualification(f.base,f.archive,f.before,f.after,f.home,limits);
  fs.cpSync(path.join(f.base,".git"),path.join(restored.staging,".git"),{recursive:true});
  assert.deepEqual(inventoryDataTree(restored.staging,f.after.dayKey),f.after);
  assert.equal(restored.resumeAuthorized,false);
  assert.equal(restored.publicationAuthorized,false);
}));
test("missing partition denies complete archive and materialization",()=>fixture(f=>{
  const limits={maxPartitions:3,maxEntriesPerPartition:1};
  capturePartitionedPrepostDeltaToIsolatedArchive(f.repo,f.archive,f.before,f.after,limits);
  fs.rmSync(path.join(f.archive,"parts","part-0002"),{recursive:true,force:true});
  assert.equal(verifyPartitionedPrepostDeltaArchive(f.archive,f.before,f.after,limits).ok,false);
  assert.throws(()=>materializePrepostDeltaForQualification(f.base,f.archive,f.before,f.after,f.home,limits),/stage20_materialization_archive_denied/);
  assert.deepEqual(materializedFolders(f),[]);
}));
test("partitioned archive rejects mismatched trusted limits and extra payload",()=>fixture(f=>{
  const limits={maxPartitions:3,maxEntriesPerPartition:1};
  capturePartitionedPrepostDeltaToIsolatedArchive(f.repo,f.archive,f.before,f.after,limits);
  assert.equal(verifyPartitionedPrepostDeltaArchive(f.archive,f.before,f.after,{maxPartitions:4,maxEntriesPerPartition:1}).ok,false);
  fs.writeFileSync(path.join(f.archive,"parts","part-0001","files","extra.json"),"{}");
  assert.equal(verifyPartitionedPrepostDeltaArchive(f.archive,f.before,f.after,limits).ok,false);
}));
test("partitioned capture rejects final tree drift and cleans incomplete archive",()=>fixture(f=>{
  const limits={maxPartitions:3,maxEntriesPerPartition:1};
  assert.throws(()=>capturePartitionedPrepostDeltaToIsolatedArchive(f.repo,f.archive,f.before,f.after,limits,{
    beforeFinalScan:()=>fs.writeFileSync(path.join(f.repo,"data/value/stable.json"),"drift")
  }),/stage20_prepost_final_tree_drift/);
  assert.equal(fs.existsSync(f.archive),false);
  assert.equal(fs.readdirSync(f.home).some(n=>n.startsWith(".prepost-partition-incomplete-")),false);
}));

test("observed incident scale of 13476 changed paths needs two bounded partitions",()=>fixture(f=>{
  const hash="a".repeat(64), changedHash="b".repeat(64);
  const old=[],next=[];
  for(let i=0;i<594;i++){
    const name="data/value/modified-"+String(i).padStart(5,"0")+".json";
    old.push({path:name,bytes:2,sha256:hash});
    next.push({path:name,bytes:2,sha256:changedHash});
  }
  for(let i=0;i<6;i++)old.push({path:"data/value/deleted-"+i+".json",bytes:2,sha256:hash});
  for(let i=0;i<12876;i++)next.push({path:"data/value/added-"+String(i).padStart(5,"0")+".json",bytes:2,sha256:hash});
  // Synthetic inventories preserve the exact production inventory schema.
  const make=rows=>{
    const {manifestSha256,...body}=f.before;
    const files=[...rows].sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
    const value={...body,files,fileCount:files.length,totalBytes:files.reduce((sum,row)=>sum+row.bytes,0)};
    return {...value,manifestSha256:createHash("sha256").update(JSON.stringify(value)).digest("hex")};
  };
  const before=make(old),after=make(next);
  assert.throws(()=>capturePrepostDeltaToIsolatedArchive(f.repo,f.archive,before,after),/stage20_prepost_delta_count_invalid/);
  const plan=planPrepostDeltaPartitions(before,after,{maxPartitions:2,maxEntriesPerPartition:10000});
  assert.equal(plan.changeCount,13476);
  assert.deepEqual(plan.parts.map(p=>p.entries.length),[10000,3476]);
  assert.equal(new Set(plan.parts.flatMap(p=>p.entries.map(e=>e.path))).size,13476);
  assert.equal(plan.parts.flatMap(p=>p.entries).filter(e=>e.op==="DELETE").length,6);
  assert.equal(plan.totalWriteBytes,26940);
  assert.equal(plan.resumeAuthorized,false);
}));


import {captureCompleteBaseForQualification,verifyCompleteBaseForQualification} from "./daily-resume-prepost-delta-archive.mjs";
test("complete base survives deletion of source including ignored and untracked files",()=>fixture(f=>{
  const dst=path.join(f.home,"base-transport");
  const receipt=captureCompleteBaseForQualification(f.base,dst,f.before);
  fs.rmSync(f.base,{recursive:true,force:true});
  const restored=verifyCompleteBaseForQualification(dst,receipt.inventorySha256);
  assert.deepEqual(restored.inventory,f.before);
  assert.equal(restored.completeBaseFileTreeVerified,true);
  assert.equal(restored.resumeAuthorized,false);
  assert.equal(fs.readFileSync(path.join(restored.payload,"data/value/ignored.json"),"utf8"),"{\"ignored\":1}\n");
  assert.equal(fs.readFileSync(path.join(restored.payload,"data/value/stable.json"),"utf8"),"{\"unchanged\":true}\n");
}));
test("complete base requires independently matching digest",()=>fixture(f=>{
  const dst=path.join(f.home,"base-transport");
  captureCompleteBaseForQualification(f.base,dst,f.before);
  assert.throws(()=>verifyCompleteBaseForQualification(dst,"0".repeat(64)),/stage20_base_inventory_pin_mismatch/);
}));
test("complete base rejects missing and extra files",()=>fixture(f=>{
  const dst=path.join(f.home,"base-transport");
  captureCompleteBaseForQualification(f.base,dst,f.before);
  const payload=path.join(dst,"payload/data/value");
  fs.writeFileSync(path.join(payload,"extra.json"),"{}");
  assert.throws(()=>verifyCompleteBaseForQualification(dst,f.before.manifestSha256),/stage20_base_payload_file_set_mismatch/);
  fs.unlinkSync(path.join(payload,"extra.json"));
  fs.unlinkSync(path.join(payload,"ignored.json"));
  assert.throws(()=>verifyCompleteBaseForQualification(dst,f.before.manifestSha256),/stage20_base_payload_file_set_mismatch/);
}));
test("complete base rejects altered bytes",()=>fixture(f=>{
  const dst=path.join(f.home,"base-transport");
  captureCompleteBaseForQualification(f.base,dst,f.before);
  fs.writeFileSync(path.join(dst,"payload/data/value/ignored.json"),"corrupt");
  assert.throws(()=>verifyCompleteBaseForQualification(dst,f.before.manifestSha256),/stage20_base_payload_bytes_mismatch/);
}));
test("complete base rejects source drift and leaves no partial archive",()=>fixture(f=>{
  const dst=path.join(f.home,"base-transport");
  fs.writeFileSync(path.join(f.base,"data/value/stable.json"),"drift");
  assert.throws(()=>captureCompleteBaseForQualification(f.base,dst,f.before),/stage20_base_source_mismatch/);
  assert.equal(fs.existsSync(dst),false);
  assert.equal(fs.readdirSync(f.home).some(x=>x.startsWith(".stage20-base-incomplete-")),false);
}));
test("complete base refuses destination inside source and existing destination",()=>fixture(f=>{
  assert.throws(()=>captureCompleteBaseForQualification(f.base,path.join(f.base,"capture"),f.before),/stage20_base_external_destination_required/);
  const dst=path.join(f.home,"base-transport");
  captureCompleteBaseForQualification(f.base,dst,f.before);
  assert.throws(()=>captureCompleteBaseForQualification(f.base,dst,f.before),/stage20_base_destination_exists/);
}));
