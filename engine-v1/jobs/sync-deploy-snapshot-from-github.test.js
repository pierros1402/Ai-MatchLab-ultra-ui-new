import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { computeDeploySnapshotManifestHash, canonicalBufferSha256 } from "../core/deploy-snapshot-release-contract.js";
import { promoteDirectory, recoverSnapshotDirectory } from "./sync-deploy-snapshot-from-github.js";

async function makeFixture() {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "aiml-exdev-"));
  const stage = path.join(root, "stage", "2026-08-06");
  const target = path.join(root, "served", "2026-08-06");
  const backup = path.join(root, "served", ".backup-2026-08-06");

  await fsp.mkdir(path.join(stage, "details"), { recursive: true });
  await fsp.mkdir(path.join(target, "details"), { recursive: true });
  await fsp.writeFile(path.join(stage, "manifest.json"), "new-manifest\n");
  await fsp.writeFile(path.join(stage, "details", "new.json"), "new-detail\n");
  await fsp.writeFile(path.join(target, "manifest.json"), "old-manifest\n");
  await fsp.writeFile(path.join(target, "details", "old.json"), "old-detail\n");
  await fsp.writeFile(path.join(target, "stale.json"), "stale\n");

  return { root, stage, target, backup };
}

async function assertPromoted({ stage, target, backup }) {
  assert.equal(await fsp.readFile(path.join(target, "manifest.json"), "utf8"), "new-manifest\n");
  assert.equal(await fsp.readFile(path.join(target, "details", "new.json"), "utf8"), "new-detail\n");
  assert.equal(fs.existsSync(path.join(target, "details", "old.json")), false);
  assert.equal(fs.existsSync(path.join(target, "stale.json")), false);
  assert.equal(fs.existsSync(stage), false);
  assert.equal(fs.existsSync(backup), false);
  assert.deepEqual((await fsp.readdir(target)).sort(), ["details", "manifest.json"]);
}

async function assertOriginal({ target, backup }) {
  assert.equal(await fsp.readFile(path.join(target, "manifest.json"), "utf8"), "old-manifest\n");
  assert.equal(await fsp.readFile(path.join(target, "details", "old.json"), "utf8"), "old-detail\n");
  assert.equal(fs.existsSync(path.join(target, "details", "new.json")), false);
  assert.equal(await fsp.readFile(path.join(target, "stale.json"), "utf8"), "stale\n");
  assert.equal(fs.existsSync(backup), false);
  assert.deepEqual((await fsp.readdir(target)).sort(), ["details", "manifest.json", "stale.json"]);
}

test("promoteDirectory falls back safely when target-to-backup rename returns EXDEV", async t => {
  const fixture = await makeFixture();
  t.after(() => fsp.rm(fixture.root, { recursive: true, force: true }));
  let injected = false;
  const rename = async (source, destination) => {
    if (!injected && source === fixture.target && destination === fixture.backup) {
      injected = true;
      const error = new Error("cross-device target move");
      error.code = "EXDEV";
      throw error;
    }
    return fsp.rename(source, destination);
  };

  await promoteDirectory(fixture.stage, fixture.target, fixture.backup, { rename });
  assert.equal(injected, true);
  await assertPromoted(fixture);
});

test("promoteDirectory restores backup then falls back when stage-to-target rename returns EXDEV", async t => {
  const fixture = await makeFixture();
  t.after(() => fsp.rm(fixture.root, { recursive: true, force: true }));
  let injected = false;
  const rename = async (source, destination) => {
    if (!injected && source === fixture.stage && destination === fixture.target) {
      injected = true;
      const error = new Error("cross-device staged move");
      error.code = "EXDEV";
      throw error;
    }
    return fsp.rename(source, destination);
  };

  await promoteDirectory(fixture.stage, fixture.target, fixture.backup, { rename });
  assert.equal(injected, true);
  await assertPromoted(fixture);
});

test("promoteDirectory EXDEV fallback does not require nested directory renames", { concurrency: false }, async t => {
  const fixture = await makeFixture();
  const realRename = fsp.rename;
  let outerInjected = false;
  let nestedRenameAttempts = 0;

  t.after(async () => {
    fsp.rename = realRename;
    await fsp.rm(fixture.root, { recursive: true, force: true });
  });

  fsp.rename = async () => {
    nestedRenameAttempts += 1;
    const error = new Error("cross-device nested move");
    error.code = "EXDEV";
    throw error;
  };

  const rename = async (source, destination) => {
    if (!outerInjected && source === fixture.target && destination === fixture.backup) {
      outerInjected = true;
      const error = new Error("cross-device target move");
      error.code = "EXDEV";
      throw error;
    }
    return realRename(source, destination);
  };

  await promoteDirectory(fixture.stage, fixture.target, fixture.backup, { rename });
  assert.equal(outerInjected, true);
  assert.equal(nestedRenameAttempts, 0);
  await assertPromoted(fixture);
});

test("promoteDirectory EXDEV copy fallback restores the previous snapshot after a copy failure", { concurrency: false }, async t => {
  const fixture = await makeFixture();
  const realCopyFile = fsp.copyFile;
  let outerInjected = false;
  let copyFailureInjected = false;

  t.after(async () => {
    fsp.copyFile = realCopyFile;
    await fsp.rm(fixture.root, { recursive: true, force: true });
  });

  fsp.copyFile = async (source, destination, ...args) => {
    if (
      !copyFailureInjected &&
      source === path.join(fixture.stage, "manifest.json") &&
      destination === path.join(fixture.target, "manifest.json")
    ) {
      copyFailureInjected = true;
      throw new Error("injected promotion copy failure");
    }
    return realCopyFile(source, destination, ...args);
  };

  const rename = async (source, destination) => {
    if (!outerInjected && source === fixture.target && destination === fixture.backup) {
      outerInjected = true;
      const error = new Error("cross-device target move");
      error.code = "EXDEV";
      throw error;
    }
    return fsp.rename(source, destination);
  };

  await assert.rejects(
    promoteDirectory(fixture.stage, fixture.target, fixture.backup, { rename }),
    /injected promotion copy failure/
  );
  assert.equal(outerInjected, true);
  assert.equal(copyFailureInjected, true);
  assert.equal(fs.existsSync(fixture.stage), true);
  await assertOriginal(fixture);
});

test("retainBackup preserves the prior target through rename promotion", async t => {
  const fixture = await makeFixture();
  t.after(() => fsp.rm(fixture.root, { recursive: true, force: true }));
  await promoteDirectory(fixture.stage, fixture.target, fixture.backup, {
    retainBackup: true
  });
  assert.equal(
    await fsp.readFile(path.join(fixture.target, "manifest.json"), "utf8"),
    "new-manifest\n"
  );
  assert.equal(
    await fsp.readFile(path.join(fixture.backup, "manifest.json"), "utf8"),
    "old-manifest\n"
  );
});

test("retainBackup preserves the prior target through EXDEV fallback", async t => {
  const fixture = await makeFixture();
  t.after(() => fsp.rm(fixture.root, { recursive: true, force: true }));
  const rename = async () => {
    throw Object.assign(new Error("forced_exdev"), { code: "EXDEV" });
  };
  await promoteDirectory(fixture.stage, fixture.target, fixture.backup, {
    rename, retainBackup: true
  });
  assert.equal(
    await fsp.readFile(path.join(fixture.target, "manifest.json"), "utf8"),
    "new-manifest\n"
  );
  assert.equal(
    await fsp.readFile(path.join(fixture.backup, "manifest.json"), "utf8"),
    "old-manifest\n"
  );
});

test("retainBackup rejects an existing backup without deleting it", async t => {
  const fixture = await makeFixture();
  t.after(() => fsp.rm(fixture.root, { recursive: true, force: true }));
  await fsp.mkdir(fixture.backup, { recursive: true });
  await fsp.writeFile(path.join(fixture.backup, "evidence.txt"), "KEEP");
  await assert.rejects(
    promoteDirectory(fixture.stage, fixture.target, fixture.backup, {
      retainBackup: true
    }),
    /retained_backup_preexisting_hold/
  );
  assert.equal(
    await fsp.readFile(path.join(fixture.backup, "evidence.txt"), "utf8"),
    "KEEP"
  );
});

async function recoveryFixture(t) {
  const dataRoot=await fsp.mkdtemp(path.join(os.tmpdir(),"aiml-recovery-"));
  t.after(()=>fsp.rm(dataRoot,{recursive:true,force:true}));
  const day="2026-08-06";
  const stageDayDir=path.join(dataRoot,"stage");
  const targetDayDir=path.join(dataRoot,"deploy-snapshots",day);
  const priorDir=path.join(dataRoot,"deploy-snapshots",".backup");
  async function release(dir,generatedAt,label){
    await fsp.mkdir(dir,{recursive:true});
    const fixtures=Buffer.from(JSON.stringify([{id:label}]));
    const value=Buffer.from("[]");
    await fsp.writeFile(path.join(dir,"fixtures.json"),fixtures);
    await fsp.writeFile(path.join(dir,"value.json"),value);
    const m={ok:true,version:"deploy-snapshot-v2",date:day,generatedAt,counts:{fixtures:1,valuePicks:0,details:0},details:[],
      fileHashes:{"fixtures.json":canonicalBufferSha256(fixtures),"value.json":canonicalBufferSha256(value)}};
    m.hash=computeDeploySnapshotManifestHash(m);
    await fsp.writeFile(path.join(dir,"manifest.json"),JSON.stringify(m));
    return m;
  }
  const previous=await release(targetDayDir,day+"T01:00:00Z","old");
  const manifest=await release(stageDayDir,day+"T02:00:00Z","new");
  const pointer=path.join(dataRoot,"deploy-snapshots","latest.json");
  await fsp.writeFile(pointer,JSON.stringify({date:day,hash:previous.hash}));
  return {dataRoot,day,stageDayDir,targetDayDir,priorDir,manifest,previous,pointer,promoteLatest:true};
}

test("recovery promotes intact previous directory and retains prior bytes",async t=>{
  const x=await recoveryFixture(t);
  const before=await fsp.readFile(path.join(x.targetDayDir,"manifest.json"));
  assert.equal(await recoverSnapshotDirectory(x),"promoted_from_intact_prior");
  assert.deepEqual(await fsp.readFile(path.join(x.priorDir,"manifest.json")),before);
  assert.equal(JSON.parse(await fsp.readFile(path.join(x.targetDayDir,"manifest.json"))).hash,x.manifest.hash);
});
test("recovery restores partial target and is idempotent with previous pointer",async t=>{
  const x=await recoveryFixture(t);
  await fsp.rename(x.targetDayDir,x.priorDir);
  await fsp.mkdir(x.targetDayDir);
  await fsp.writeFile(path.join(x.targetDayDir,"partial.json"),"broken");
  const before=await fsp.readFile(path.join(x.priorDir,"manifest.json"));
  assert.equal(await recoverSnapshotDirectory(x),"restored_from_verified_generation");
  assert.equal(await recoverSnapshotDirectory(x),"already_promoted");
  assert.deepEqual(await fsp.readFile(path.join(x.priorDir,"manifest.json")),before);
  assert.equal(fs.existsSync(path.join(x.targetDayDir,"partial.json")),false);
  assert.deepEqual(await fsp.readdir(x.targetDayDir),await fsp.readdir(x.stageDayDir));
});
test("recovery repairs missing target after prior directory rename",async t=>{
  const x=await recoveryFixture(t);
  await fsp.rename(x.targetDayDir,x.priorDir);
  assert.equal(await recoverSnapshotDirectory(x),"restored_from_verified_generation");
  assert.equal(JSON.parse(await fsp.readFile(path.join(x.targetDayDir,"manifest.json"))).hash,x.manifest.hash);
});
test("recovery refuses corrupted prior bytes without altering partial target",async t=>{
  const x=await recoveryFixture(t);
  await fsp.rename(x.targetDayDir,x.priorDir);
  await fsp.writeFile(path.join(x.priorDir,"fixtures.json"),"[]");
  await fsp.mkdir(x.targetDayDir);
  await fsp.writeFile(path.join(x.targetDayDir,"partial.json"),"KEEP");
  await assert.rejects(recoverSnapshotDirectory(x),/staged_fixture_count_mismatch|staged_file_hash_mismatch/);
  assert.deepEqual(await fsp.readdir(x.targetDayDir),["partial.json"]);
  assert.equal(await fsp.readFile(path.join(x.targetDayDir,"partial.json"),"utf8"),"KEEP");
});
test("recovery refuses newer latest pointer before changing target",async t=>{
  const x=await recoveryFixture(t);
  const before=await fsp.readFile(path.join(x.targetDayDir,"manifest.json"));
  await fsp.writeFile(x.pointer,JSON.stringify({date:"2026-08-07",hash:"a".repeat(64)}));
  await assert.rejects(recoverSnapshotDirectory(x),/latest_day_regression/);
  assert.deepEqual(await fsp.readFile(path.join(x.targetDayDir,"manifest.json")),before);
  assert.equal(fs.existsSync(x.priorDir),false);
});
test("recovery refuses missing historical baseline and same-day unbound latest",async t=>{
  const x=await recoveryFixture(t);
  await fsp.rm(x.targetDayDir,{recursive:true});
  await assert.rejects(recoverSnapshotDirectory(x),/active_pointer_unbound/);
  await assert.rejects(recoverSnapshotDirectory({...x,promoteLatest:false}),/missing_historical_baseline_hold/);
  assert.equal(fs.existsSync(x.targetDayDir),false);
});
test("recovery refuses symlink entry instead of following it", {skip:process.platform==="win32"},async t=>{
  const x=await recoveryFixture(t);
  await fsp.symlink(path.join(x.stageDayDir,"fixtures.json"),path.join(x.targetDayDir,"linked.json"));
  await assert.rejects(recoverSnapshotDirectory(x),/nonregular_entry/);
  assert.equal(fs.existsSync(x.priorDir),false);
});
