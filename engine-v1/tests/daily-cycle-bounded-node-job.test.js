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
