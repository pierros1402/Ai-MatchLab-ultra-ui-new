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


// Actual writer in a disposable project root. Only remote transport is mocked.
// SIGKILL occurs at a real filesystem mutation, not at a simulated state flag.
test("complete writer resumes SIGKILL between directory promotion and runtime mirror", {skip:process.platform!=="linux",timeout:120000},async t=>{
  const root=await fsp.mkdtemp(path.join(os.tmpdir(),"aiml-writer-crash-"));
  t.after(()=>fsp.rm(root,{recursive:true,force:true}));
  // Preserve the actual repository source layout, including cross-root imports.
  // Never copy mutable production data or stub dependencies. The installed
  // package tree is read-only input for this isolated child.
  const engine=path.resolve(new URL("..",import.meta.url).pathname);
  const project=path.dirname(engine);
  const filter=p=>!p.split(path.sep).some(n=>n==="node_modules"||n===".git");
  for(const name of ["engine-v1","workers","harvesters","assets","tools","startup"]){
    await fsp.cp(path.join(project,name),path.join(root,name),{recursive:true,filter});
  }
  for(const name of ["package.json","package-lock.json"]){
    await fsp.copyFile(path.join(project,name),path.join(root,name));
  }
  for(const prefix of ["engine-v1",""]){
    const installed=path.join(project,prefix,"node_modules");
    if(fs.existsSync(installed))await fsp.symlink(installed,path.join(root,prefix,"node_modules"),"dir");
  }
  const day="2026-08-06",ref="a".repeat(40);
  const remote={};
  const json=(p,v)=>remote[p]=JSON.stringify(v);
  const base="data/deploy-snapshots/"+day+"/";
  json(base+"fixtures.json",[{id:"fixture"}]);json(base+"value.json",[]);
  const manifest={ok:true,version:"deploy-snapshot-v2",date:day,generatedAt:day+"T02:00:00Z",counts:{fixtures:1,valuePicks:0,details:0},details:[],
    fileHashes:{"fixtures.json":canonicalBufferSha256(Buffer.from(remote[base+"fixtures.json"])),"value.json":canonicalBufferSha256(Buffer.from(remote[base+"value.json"]))}};
  manifest.hash=computeDeploySnapshotManifestHash(manifest);
  json(base+"manifest.json",manifest);
  json("data/deploy-snapshots/latest.json",{date:day,hash:manifest.hash});
  json("data/value-comparison/"+day+".json",{ok:true,date:day,plans:{A:{},A2:{},B:{},B2:{}}});
  json("data/build-reports/"+day+".json",{dayKey:day});
  json("data/system-health/"+day+".json",{dayKey:day});
  json("data/coverage-readiness/"+day+".json",{dayKey:day,activeCompetitionCompleteness:{schema:"ai-matchlab.active-competition-completeness.v1",proven:true}});
  json("data/foundation-integrity/"+day+".json",{dayKey:day,modelReady:true,publicationReady:true});
  await fsp.writeFile(path.join(root,"remote.json"),JSON.stringify(remote));
  const code=[
    'import fs from "node:fs/promises";',
    'import path from "node:path";',
    'const root=process.cwd(), remote=JSON.parse(await fs.readFile("remote.json","utf8"));',
    'globalThis.fetch=async url=>{const u=new URL(url);if(u.hostname!=="raw.githubusercontent.com")throw Error("unexpected network");const p=u.pathname.split("/").slice(4).join("/");return Object.hasOwn(remote,p)?new Response(remote[p]):new Response("",{status:404});};',
    'const rename=fs.rename;',
    'fs.rename=async(a,b)=>{await rename(a,b);if(process.argv[2]==="crash"&&b===path.join(root,"data","deploy-snapshots","2026-08-06"))process.kill(process.pid,"SIGKILL");};',
    'const m=await import("./engine-v1/jobs/sync-deploy-snapshot-from-github.js");',
    'const result=await m.syncDeploySnapshotFromGithub("2026-08-06",{ref:"a".repeat(40)});console.log(JSON.stringify(result));'
  ].join("\n");
  await fsp.writeFile(path.join(root,"runner.mjs"),code);
  const {spawn}=await import("node:child_process");
  async function run(mode){return await new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,["runner.mjs",mode],{cwd:root,env:{...process.env,SNAPSHOT_SYNC_REPO:"pierros1402/Ai-MatchLab-ultra-ui-new",SNAPSHOT_SYNC_MULTI_ODDS_DAYS:"0"},stdio:["ignore","pipe","pipe"]});
    let stdout="",stderr="";child.stdout.on("data",c=>stdout+=c);child.stderr.on("data",c=>stderr+=c);
    child.once("error",reject);child.once("close",(code,signal)=>resolve({code,signal,stdout,stderr}));
  });}
  const first=await run("crash");
  assert.equal(first.signal,"SIGKILL",first.stderr);
  const data=path.join(root,"data"),marker=path.join(data,".snapshot-sync","publication-guard.json");
  const journal=JSON.parse(await fsp.readFile(marker,"utf8"));
  assert.equal(journal.ref,ref);
  assert.equal(journal.manifestHash,manifest.hash);
  assert.equal(fs.existsSync(path.join(data,"deploy-snapshots","latest.json")),false);
  // Boot the actual Engine, not a second manually invoked recovery writer.
  // The preload is transport-only and inherited by the real spawned child.
  const preload=path.join(root,"transport.mjs");
  await fsp.writeFile(preload,[
    'import fs from "node:fs/promises";',
    'const remote=JSON.parse(await fs.readFile(new URL("./remote.json",import.meta.url),"utf8"));',
    'const nativeFetch=globalThis.fetch;',
    'globalThis.fetch=async (url,options)=>{const u=new URL(url);if(u.hostname==="127.0.0.1"||u.hostname==="localhost")return nativeFetch(url,options);if(u.hostname!=="raw.githubusercontent.com"||u.pathname.split("/")[3]!=="a".repeat(40))throw Error("unexpected remote authority "+u);const p=u.pathname.split("/").slice(4).join("/");return Object.hasOwn(remote,p)?new Response(remote[p]):new Response("",{status:404});};'
  ].join("\n"));
  // Reserve an ephemeral loopback port, then release it for the Engine.
  const net=await import("node:net");
  const server=net.createServer();
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  const port=server.address().port;
  await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));
  const env={...process.env,PORT:String(port),APP_MODE:"SNAPSHOT_ONLY",ALLOW_RUNTIME_BUILDS:"0",AIML_ALLOW_RUNTIME_BUILDS:"0",
    SNAPSHOT_SYNC_REPO:"pierros1402/Ai-MatchLab-ultra-ui-new",SNAPSHOT_SYNC_MULTI_ODDS_DAYS:"0",
    NODE_OPTIONS:"--import="+preload};
  const child=spawn(process.execPath,["index.js"],{cwd:path.join(root,"engine-v1"),env,stdio:["ignore","pipe","pipe"]});
  let engineLog="";
  child.stdout.on("data",c=>engineLog+=c);child.stderr.on("data",c=>engineLog+=c);
  const closed=new Promise((resolve,reject)=>{child.once("error",reject);child.once("close",(code,signal)=>resolve({code,signal}));});
  try {
    let health=null;
    const deadline=Date.now()+25000;
    while(Date.now()<deadline){
      if(child.exitCode!==null||child.signalCode!==null)throw Error("Engine exited: "+engineLog);
      try{const response=await fetch("http://127.0.0.1:"+port+"/health",{signal:AbortSignal.timeout(1000)});if(response.ok)health=await response.json();}catch{}
      if(health?.ok===true&&!fs.existsSync(marker)&&engineLog.includes('"recovered":true'))break;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.equal(health?.ok,true,engineLog);
    assert.match(engineLog,/\[snapshot-recovery\]/);
    assert.match(engineLog,/"recovered":true/);
    assert.match(engineLog,new RegExp('"ref":"'+ref+'"'));
    assert.equal(fs.existsSync(marker),false,engineLog);
  }finally{if(child.exitCode===null&&child.signalCode===null)child.kill("SIGTERM");await closed;}

  assert.equal(fs.existsSync(marker),false);
  assert.equal(JSON.parse(await fsp.readFile(path.join(data,"deploy-snapshots","latest.json"))).hash,manifest.hash);
  const pointer=JSON.parse(await fsp.readFile(path.join(data,".snapshot-sync","immutable-generations",day,"current.json")));
  assert.equal(pointer.generation,journal.generation);
  assert.deepEqual(await fsp.readFile(path.join(data,"value-comparison",day+".json")),Buffer.from(remote["data/value-comparison/"+day+".json"]));
  // Exact retry must leave every published byte and the active generation intact.
  const syncState=path.join(data,"deploy-snapshots","runtime-sync-state.json");
  const priorState=await fsp.readFile(syncState);
  const versions=path.join(data,".snapshot-sync","immutable-generations",day,"versions");
  const priorVersions=(await fsp.readdir(versions)).sort();
  const third=await run("replay");
  assert.equal(third.code,0,third.stderr);
  const replay=JSON.parse(third.stdout.trim().split("\n").at(-1));
  assert.equal(replay.replayed,true);
  assert.equal(replay.generation,journal.generation);
  assert.deepEqual(await fsp.readFile(syncState),priorState);
  assert.deepEqual((await fsp.readdir(versions)).sort(),priorVersions);
  assert.equal(fs.existsSync(marker),false);
  // A newer latest release must never be replaced by the old pinned retry.
  const latestFile=path.join(data,"deploy-snapshots","latest.json");
  const newer=Buffer.from(JSON.stringify({date:"2026-08-07",hash:"b".repeat(64)}));
  await fsp.writeFile(latestFile,newer);
  const stale=await run("stale");
  assert.notEqual(stale.code,0);
  assert.match(stale.stderr,/publication_order_latest_day_regression/);
  assert.deepEqual(await fsp.readFile(latestFile),newer);
  assert.deepEqual(await fsp.readFile(syncState),priorState);
  assert.equal(fs.existsSync(marker),false);

  // The actual settlement writer dies after the immutable pointer rename.
  // Its existing admission receipt and all three committed copies must be
  // sufficient for the real Engine watchdog to finish without new writes.
  const comparisonPath="data/value-comparison/"+day+".json";
  // Give the original comparison a known earlier generation timestamp.
  // The prior fixture intentionally had no timestamp. Use identical input
  // bytes instead, so ordering permits the initial settlement provenance.
  const originalComparison=Buffer.from(remote[comparisonPath]);
  const settlementCode=[
    'import fs from "node:fs/promises";',
    'import path from "node:path";',
    'const root=process.cwd();const remote=JSON.parse(await fs.readFile("remote.json","utf8"));',
    'globalThis.fetch=async url=>{const u=new URL(url);if(u.hostname!=="raw.githubusercontent.com")throw Error("unexpected network");const p=u.pathname.split("/").slice(4).join("/");return Object.hasOwn(remote,p)?new Response(remote[p]):new Response("",{status:404});};',
    'const rename=fs.rename;fs.rename=async(a,b)=>{await rename(a,b);if(b===path.join(root,"data",".snapshot-sync","immutable-generations","2026-08-06","current.json"))process.kill(process.pid,"SIGKILL");};',
    'const m=await import("./engine-v1/jobs/sync-deploy-snapshot-from-github.js");await m.syncValueComparisonFromGithub("2026-08-06",{ref:"a".repeat(40)});'
  ].join("\n");
  await fsp.writeFile(path.join(root,"settlement-crash.mjs"),settlementCode);
  const settlementChild=spawn(process.execPath,["settlement-crash.mjs"],{cwd:root,env,stdio:["ignore","pipe","pipe"]});
  let settlementErr="";settlementChild.stderr.on("data",c=>settlementErr+=c);
  const settlementExit=await new Promise((resolve,reject)=>{settlementChild.once("error",reject);settlementChild.once("close",(code,signal)=>resolve({code,signal}));});
  assert.equal(settlementExit.signal,"SIGKILL",settlementErr);
  const settlementPointer=await fsp.readFile(path.join(data,".snapshot-sync","immutable-generations",day,"current.json"));
  const settlementVersions=(await fsp.readdir(versions)).sort();
  assert.equal(JSON.parse(await fsp.readFile(marker,"utf8")).mode,"settlement");
  const engine2=spawn(process.execPath,["index.js"],{cwd:path.join(root,"engine-v1"),env,stdio:["ignore","pipe","pipe"]});
  let log2="";
  engine2.stdout.on("data",c=>log2+=c);engine2.stderr.on("data",c=>log2+=c);
  const closed2=new Promise((resolve,reject)=>{engine2.once("error",reject);engine2.once("close",resolve);});
  try{
    const deadline=Date.now()+25000;
    while(Date.now()<deadline){
      if(engine2.exitCode!==null||engine2.signalCode!==null)throw Error("Engine exited: "+log2);
      if(!fs.existsSync(marker)&&log2.includes('"recovered":true'))break;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.match(log2,/"mode":"settlement"/);
    assert.match(log2,/"recovered":true/);
    assert.equal(fs.existsSync(marker),false,log2);
    assert.deepEqual(await fsp.readFile(path.join(data,".snapshot-sync","immutable-generations",day,"current.json")),settlementPointer);
    assert.deepEqual((await fsp.readdir(versions)).sort(),settlementVersions);
    assert.deepEqual(await fsp.readFile(path.join(data,"value-comparison",day+".json")),originalComparison);
    assert.deepEqual(await fsp.readFile(latestFile),newer);
  }finally{if(engine2.exitCode===null&&engine2.signalCode===null)engine2.kill("SIGTERM");await closed2;}
});

test("first promotion creates absent served parent without inventing a backup",async t=>{
  const x=await makeFixture();
  t.after(()=>fsp.rm(x.root,{recursive:true,force:true}));
  await fsp.rm(path.dirname(x.target),{recursive:true});
  await promoteDirectory(x.stage,x.target,x.backup,{retainBackup:true});
  await assertPromoted(x);
});


test("automatic snapshot recovery tickets cannot originate fresh publication or succeed a changed owner",async()=>{
  const {assertSnapshotRecoveryTicket}=await import("./sync-deploy-snapshot-from-github.js");
  const token="12345678-1234-1234-1234-123456789abc";
  const ownerToken="abcdefab-1234-1234-1234-123456789abc";
  const day="2026-08-06",ref="a".repeat(40);
  const proof={state:"GONE",mode:"snapshot",day,ref,token,ownerToken,generation:"b".repeat(32),backupName:".backup"};
  const ticket={token,ownerToken};
  assert.doesNotThrow(()=>assertSnapshotRecoveryTicket(proof,ticket,day,ref));
  for(const changed of [{state:"NONE"},{...proof,state:"LIVE"},{...proof,state:"UNKNOWN"},{...proof,token:ownerToken},{...proof,ownerToken:token},{...proof,ref:"c".repeat(40)},{...proof,mode:"settlement"},{...proof,generation:null}]){
    assert.throws(()=>assertSnapshotRecoveryTicket(changed,ticket,day,ref),/snapshot_recovery_ticket_hold/);
  }
  assert.throws(()=>assertSnapshotRecoveryTicket(proof,{token},day,ref),/snapshot_recovery_ticket_hold/);
  assert.throws(()=>assertSnapshotRecoveryTicket(proof,ticket,"2026-08-07",ref),/snapshot_recovery_ticket_hold/);
  assert.doesNotThrow(()=>assertSnapshotRecoveryTicket({state:"NONE"},null,day,ref));
});


import { publicationOrderRejection, inspectPublicationOrder } from "./sync-deploy-snapshot-from-github.js";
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


import { publicationAncestryProven, publicationWitnessBinding, inspectPublicationAncestry } from "./sync-deploy-snapshot-from-github.js";
const previousRef = "a".repeat(40);
const incomingRef = "b".repeat(40);
const priorManifest = {...incomingOrder, generatedAt:"2026-12-13T11:00:00Z"};
const priorEntry = {ref:previousRef,manifestHash:priorManifest.hash,generatedAt:priorManifest.generatedAt};
const priorState = {schema:"ai-matchlab.runtime-snapshot-sync.v2",days:{[orderDay]:priorEntry}};
const ancestryProof = {status:"ahead",ahead_by:1,behind_by:0,base_commit:{sha:previousRef},merge_base_commit:{sha:previousRef}};
for (const [label, proof, expected] of [
  ["descendant",ancestryProof,true],
  ["diverged",{...ancestryProof,status:"diverged"},false],
  ["behind",{...ancestryProof,status:"behind"},false],
  ["nonzero behind",{...ancestryProof,behind_by:1},false],
  ["zero ahead",{...ancestryProof,ahead_by:0},false],
  ["wrong base",{...ancestryProof,base_commit:{sha:incomingRef}},false],
  ["wrong ancestor",{...ancestryProof,merge_base_commit:{sha:incomingRef}},false],
  ["absent proof",null,false]
]) test("publication ancestry: "+label,()=>assert.equal(publicationAncestryProven(proof,previousRef,incomingRef),expected));

for (const [label, overrides, expected] of [
  ["bound state",{}, {previousRef}],
  ["bound state and generation",{pinned:priorEntry},{previousRef}],
  ["generation fallback",{state:undefined,pinned:priorEntry},{previousRef}],
  ["new day",{state:undefined,activeManifest:undefined},{previousRef:null}],
  ["legacy missing",{state:undefined},{rejection:"publication_order_legacy_witness_required"}],
  ["legacy identical hash and time",{state:undefined,manifest:priorManifest},{rejection:"publication_order_legacy_witness_required"}],
  ["malformed state",{state:null},{rejection:"publication_order_witness_invalid"}],
  ["null entry",{state:{...priorState,days:{[orderDay]:null}}},{rejection:"publication_order_witness_unbound"}],
  ["witness without manifest",{activeManifest:undefined},{rejection:"publication_order_witness_without_manifest"}],
  ["conflicting generation",{pinned:{...priorEntry,ref:incomingRef}},{rejection:"publication_order_generation_unbound"}],
  ["same ref different release",{ref:previousRef},{rejection:"publication_order_same_ref_conflict"}],
  ["same ref same release",{ref:previousRef,manifest:priorManifest},{previousRef}]
]) test("publication witness: "+label,()=>assert.deepEqual(publicationWitnessBinding({
  day:orderDay,ref:incomingRef,manifest:incomingOrder,activeManifest:priorManifest,state:priorState,...overrides
}),expected));

test("ancestry inspection is read-only and distinguishes missing proof from corrupt evidence",async t=>{
  const root=await fsp.mkdtemp(path.join(os.tmpdir(),"aiml-ancestry-"));
  t.after(()=>fsp.rm(root,{recursive:true,force:true}));
  const targetDayDir=path.join(root,"deploy-snapshots",orderDay);
  await fsp.mkdir(targetDayDir,{recursive:true});
  const manifestFile=path.join(targetDayDir,"manifest.json");
  const witnessFile=path.join(root,"deploy-snapshots","runtime-sync-state.json");
  await fsp.writeFile(manifestFile,JSON.stringify(priorManifest));
  await fsp.writeFile(witnessFile,JSON.stringify(priorState));
  const options={dataRoot:root,targetDayDir,day:orderDay,ref:incomingRef,manifest:incomingOrder,repo:"test/repo"};
  let calls=0;
  assert.equal(await inspectPublicationAncestry({...options,compare:async(a,b)=>{
    calls++;assert.equal(a,previousRef);assert.equal(b,incomingRef);return ancestryProof;
  }}),null);
  assert.equal(calls,1);
  assert.equal(await inspectPublicationAncestry({...options,compare:async()=>{throw Error("transport");}}),"publication_order_ancestry_unavailable");
  assert.equal(await inspectPublicationAncestry({...options,compare:async()=>null}),"publication_order_ancestry_unproven");
  assert.equal(await fsp.readFile(manifestFile,"utf8"),JSON.stringify(priorManifest));
  assert.equal(await fsp.readFile(witnessFile,"utf8"),JSON.stringify(priorState));
  const pointer=path.join(root,".snapshot-sync","immutable-generations",orderDay,"current.json");
  await fsp.mkdir(path.dirname(pointer),{recursive:true});
  await fsp.writeFile(pointer,"{");
  await assert.rejects(inspectPublicationAncestry({...options,compare:async()=>{throw Error("must not compare");}}),/pointer_missing_or_invalid/);
  assert.equal(await fsp.readFile(pointer,"utf8"),"{");
});
