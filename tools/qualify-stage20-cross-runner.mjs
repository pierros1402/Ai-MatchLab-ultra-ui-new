// Synthetic qualification only. No production data, resume or publication.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {inventoryDataTree} from "../engine-v1/core/daily-resume-complete-data-inventory.mjs";
import {captureCompleteBaseForQualification,verifyCompleteBaseForQualification,
  capturePartitionedPrepostDeltaToIsolatedArchive,verifyPartitionedPrepostDeltaArchive,
  materializePrepostDeltaForQualification} from "../engine-v1/core/daily-resume-prepost-delta-archive.mjs";
const [mode,root]=process.argv.slice(2);
assert.ok(path.isAbsolute(root));
const day="2026-11-23", limits={maxPartitions:4,maxEntriesPerPartition:1};
const git=(cwd,...args)=>execFileSync("git",args,{cwd,encoding:"utf8"}).trim();
const write=(repo,p,s)=>{const f=path.join(repo,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,s);};
const json=(p)=>JSON.parse(fs.readFileSync(p,"utf8"));
const identity=()=>({run:process.env.GITHUB_RUN_ID,attempt:process.env.GITHUB_RUN_ATTEMPT,workflowSha:process.env.GITHUB_SHA});
for(const v of Object.values(identity()))assert.ok(v);
const bundle=path.join(root,"bundle");
if(mode==="capture"){
  fs.mkdirSync(root,{recursive:true});
  fs.mkdirSync(bundle);
  const repo=path.join(root,"source");fs.mkdirSync(repo);
  git(repo,"init","-q","--initial-branch=main");
  git(repo,"config","user.name","Qualification");
  git(repo,"config","user.email","qualification@example.invalid");
  write(repo,".gitignore","data/value/ignored.json\n");
  write(repo,"data/value/original.json","old\n");
  write(repo,"data/value/stable.json","stable\n");
  write(repo,"data/value/ignored.json","ignored-before\n");
  git(repo,"add",".gitignore","data/value/original.json");
  git(repo,"commit","-qm","fixture");
  const before=inventoryDataTree(repo,day);
  captureCompleteBaseForQualification(repo,path.join(bundle,"base"),before);
  // Transport only the synthetic commit graph, not the original worktree.
  git(repo,"bundle","create",path.join(bundle,"source.bundle"),"main");
  fs.unlinkSync(path.join(repo,"data/value/original.json"));
  write(repo,"data/value/ignored.json","ignored-after\n");
  write(repo,"data/value/new.json","new\n");
  const after=inventoryDataTree(repo,day);
  const delta=capturePartitionedPrepostDeltaToIsolatedArchive(repo,path.join(bundle,"delta"),before,after,limits);
  fs.writeFileSync(path.join(bundle,"after.json"),JSON.stringify(after));
  const pin={...identity(),before:before.manifestSha256,after:after.manifestSha256,
    checkpoint:delta.checkpointSha256,source:before.sourceCommit};
  fs.appendFileSync(process.env.GITHUB_OUTPUT,"pin="+JSON.stringify(pin)+"\n");
  fs.rmSync(repo,{recursive:true,force:true});
  console.log("CAPTURE_COMPLETE_SOURCE_REMOVED");
}else if(mode==="restore"){
  const pin=JSON.parse(process.env.CHECKPOINT_PIN);
  for(const [k,v] of Object.entries(identity()))assert.equal(pin[k],v);
  const base=verifyCompleteBaseForQualification(path.join(bundle,"base"),pin.before);
  const after=json(path.join(bundle,"after.json"));
  assert.equal(after.manifestSha256,pin.after);
  assert.equal(base.inventory.sourceCommit,pin.source);
  const checked=verifyPartitionedPrepostDeltaArchive(path.join(bundle,"delta"),base.inventory,after,limits);
  assert.equal(checked.ok,true,checked.reason);
  assert.equal(checked.evidenceSha256,pin.checkpoint);
  const checkout=path.join(root,"reconstructed-base");
  git(root,"clone","--no-checkout",path.join(bundle,"source.bundle"),checkout);
  git(checkout,"checkout","--detach",pin.source);
  fs.rmSync(path.join(checkout,"data"),{recursive:true,force:true});
  fs.cpSync(path.join(base.payload,"data"),path.join(checkout,"data"),{recursive:true});
  assert.deepEqual(inventoryDataTree(checkout,day),base.inventory);
  const restored=materializePrepostDeltaForQualification(checkout,path.join(bundle,"delta"),base.inventory,after,root,limits);
  assert.equal(restored.checkpointSha256,pin.checkpoint);
  assert.equal(restored.resumeAuthorized,false);
  fs.cpSync(path.join(checkout,".git"),path.join(restored.staging,".git"),{recursive:true});
  assert.deepEqual(inventoryDataTree(restored.staging,day),after);
  assert.equal(fs.existsSync(path.join(restored.staging,"data/value/original.json")),false);
  assert.equal(fs.readFileSync(path.join(restored.staging,"data/value/ignored.json"),"utf8"),"ignored-after\n");
  console.log("CROSS_RUNNER_EXACT_POST_TREE_PASS");
  console.log("PRODUCTION_RESUME_AUTHORIZED=false");
}else throw Error("unknown mode");
