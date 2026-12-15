import test from "node:test";
import assert from "node:assert/strict";
import { runBoundedNodeJob } from "../jobs/daily-cycle-bounded-node-job.js";

const quiet = { log() {}, warn() {}, timeoutMs: 5000, heartbeatMs: 50, graceMs: 100 };

test("successful child returns success", async () => {
  const result = await runBoundedNodeJob(["-e", "process.exit(0)"], "success", quiet);
  assert.equal(result.status, 0);
  assert.equal(result.error, undefined);
  assert.equal(result.timedOut, false);
});

test("nonzero exit is not success", async () => {
  const result = await runBoundedNodeJob(["-e", "process.exit(7)"], "failure", quiet);
  assert.equal(result.status, 7);
  assert.equal(result.error, "job_exit:7");
});

test("hanging child triggers deadline and heartbeat", async () => {
  const events = [];
  const result = await runBoundedNodeJob(["-e", "setInterval(()=>{},1000)"], "hang", {
    ...quiet, timeoutMs: 300, log: event => events.push(event)
  });
  assert.equal(result.timedOut, true);
  assert.equal(result.error, "job_timeout");
  assert.notEqual(result.status, 0);
  assert.ok(events.includes("[daily-cycle] node-job:heartbeat"));
});

test("invalid cwd cannot be reported as success", async () => {
  const result = await runBoundedNodeJob(["-e", "process.exit(0)"], "spawn-failure", {
    ...quiet, cwd: process.cwd() + "/nonexistent-" + process.pid
  });
  assert.notEqual(result.status, 0);
  assert.ok(result.error);
});

test("invalid budgets fail before launch", () => {
  assert.throws(() => runBoundedNodeJob([], "invalid", {...quiet, timeoutMs: 0}), /invalid_job_budget/);
});

test("timeout escalates even when the group leader exits before a resistant descendant", {skip: process.platform === "win32"}, async () => {
  const {mkdtempSync, readFileSync, rmSync, existsSync} = await import("node:fs");
  const {tmpdir} = await import("node:os");
  const {join} = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "daily-group-"));
  const pidFile = join(dir, "pid");
  const marker = join(dir, "survived");
  let pid;
  try {
    const descendant = "process.on('SIGTERM',()=>{}); require('fs').writeFileSync(process.argv[1],String(process.pid)); setTimeout(()=>require('fs').writeFileSync(process.argv[2],'alive'),2500); setInterval(()=>{},1000)";
    const leader = "require('child_process').spawn(process.execPath,['-e',process.argv[1],process.argv[2],process.argv[3]],{stdio:'ignore'}); setInterval(()=>{},1000)";
    const result = await runBoundedNodeJob(["-e", leader, descendant, pidFile, marker], "group-timeout", {...quiet, timeoutMs: 1200, graceMs: 200});
    assert.equal(result.error, "job_timeout");
    assert.ok(existsSync(pidFile), "descendant must have started");
    pid = Number(readFileSync(pidFile,"utf8"));
    await new Promise(resolve => setTimeout(resolve, 1800));
    assert.equal(existsSync(marker), false, "resistant descendant must not survive escalation");
  } finally {
    if (!pid && existsSync(pidFile)) pid = Number(readFileSync(pidFile,"utf8"));
    if (Number.isSafeInteger(pid) && pid > 0) {
      try { process.kill(pid,"SIGKILL"); } catch (e) { if(e.code !== "ESRCH") throw e; }
    }
    rmSync(dir,{recursive:true,force:true});
  }
});

test("missing close after escalation terminates the runner fail closed", async () => {
  const {spawnSync} = await import("node:child_process");
  const url = new URL("../jobs/daily-cycle-bounded-node-job.js", import.meta.url).href;
  const script = [
    'import { ChildProcess } from "node:child_process";',
    'import { runBoundedNodeJob } from ' + JSON.stringify(url) + ';',
    'const emit = ChildProcess.prototype.emit;',
    'ChildProcess.prototype.emit = function(event, ...args) { if (event === "close") return false; return emit.call(this,event,...args); };',
    'await runBoundedNodeJob(["-e","setInterval(()=>{},1000)"],"missing-close",{timeoutMs:300,heartbeatMs:50,graceMs:100,closeGraceMs:100,log(){},warn(){}});',
    'console.log("UNSAFE_CONTINUATION");'
  ].join("\n");
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {encoding:"utf8",timeout:5000});
  assert.equal(result.error, undefined);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /node-job:termination-unconfirmed/);
  assert.doesNotMatch(result.stdout, /UNSAFE_CONTINUATION/);
});

test("invalid terminal confirmation budget is rejected before launch", () => {
  assert.throws(() => runBoundedNodeJob([], "invalid-close", {...quiet, closeGraceMs: 0}), /invalid_job_budget:closeGraceMs/);
});
