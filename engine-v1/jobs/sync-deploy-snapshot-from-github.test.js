import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promoteDirectory } from "./sync-deploy-snapshot-from-github.js";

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


import { publicationOrderRejection, inspectPublicationOrder } from "./sync-deploy-snapshot-from-github.js";
import { computeDeploySnapshotManifestHash } from "../core/deploy-snapshot-release-contract.js";
const orderDay = "2026-12-13";
const incomingOrder = {date:orderDay, hash:"a".repeat(64), generatedAt:"2026-12-13T12:00:00Z"};
for (const [label, overrides, expected] of [
  ["bootstrap", {}, null],
  ["identical", {activeManifest:incomingOrder}, null],
  ["newer", {activeManifest:{...incomingOrder,generatedAt:"2026-12-13T11:00:00Z"}}, null],
  ["latest regression", {activeLatest:{date:"2026-12-14",hash:"b".repeat(64)}}, "publication_order_latest_day_regression"],
  ["historical nonpromotion", {promoteLatest:false,activeLatest:{date:"2026-12-14",hash:"b".repeat(64)}}, null],
  ["manifest regression", {activeManifest:{...incomingOrder,generatedAt:"2026-12-13T13:00:00Z"}}, "publication_order_manifest_regression_or_conflict"],
  ["same time conflict", {activeManifest:{...incomingOrder,hash:"b".repeat(64)}}, "publication_order_manifest_regression_or_conflict"],
  ["invalid day", {activeLatest:{date:"2026-02-30",hash:"a".repeat(64)}}, "publication_order_invalid_active_day"],
  ["invalid pointer hash", {activeLatest:{date:orderDay,hash:"bad"}}, "publication_order_invalid_active_day"],
  ["missing active day", {activeLatest:{date:orderDay,hash:incomingOrder.hash}}, "publication_order_active_pointer_unbound"],
  ["unbound pointer", {activeLatest:{date:orderDay,hash:"b".repeat(64)},activeManifest:incomingOrder}, "publication_order_active_pointer_unbound"],
  ["bound pointer", {activeLatest:{date:orderDay,hash:incomingOrder.hash},activeManifest:incomingOrder}, null],
  ["wrong manifest date", {activeManifest:{...incomingOrder,date:"2026-12-12"}}, "publication_order_invalid_manifest_evidence"],
  ["null manifest", {activeManifest:null}, "publication_order_invalid_manifest_evidence"],
  ["invalid incoming", {manifest:{}}, "publication_order_invalid_incoming"]
]) test("publication order: "+label,()=>assert.equal(publicationOrderRejection({day:orderDay,promoteLatest:true,manifest:incomingOrder,...overrides}),expected));

test("publication order reads active evidence without changing it", async t=>{
  const root=await fsp.mkdtemp(path.join(os.tmpdir(),"aiml-order-"));
  t.after(()=>fsp.rm(root,{recursive:true,force:true}));
  const targetDayDir=path.join(root,"deploy-snapshots",orderDay);
  const options={dataRoot:root,targetDayDir,day:orderDay,promoteLatest:true,manifest:incomingOrder};
  assert.equal(await inspectPublicationOrder(options),null);
  await fsp.mkdir(targetDayDir,{recursive:true});
  assert.equal(await inspectPublicationOrder(options),"publication_order_missing_active_manifest");
  const file=path.join(targetDayDir,"manifest.json");
  await fsp.writeFile(file,"{");
  await assert.rejects(inspectPublicationOrder(options),SyntaxError);
  assert.equal(await fsp.readFile(file,"utf8"),"{");
  const active={ok:true,date:orderDay,counts:{details:0},details:[],generatedAt:"2026-12-13T11:00:00Z"};
  active.hash=computeDeploySnapshotManifestHash(active);
  const raw=JSON.stringify(active);
  await fsp.writeFile(file,raw);
  assert.equal(await inspectPublicationOrder(options),null);
  await fsp.writeFile(path.join(root,"deploy-snapshots","latest.json"),JSON.stringify({date:orderDay,hash:active.hash}));
  assert.equal(await inspectPublicationOrder(options),null);
  assert.equal(await fsp.readFile(file,"utf8"),raw);
  await fsp.writeFile(file,JSON.stringify({...active,hash:"f".repeat(64)}));
  assert.equal(await inspectPublicationOrder(options),"publication_order_invalid_manifest_evidence");
});
