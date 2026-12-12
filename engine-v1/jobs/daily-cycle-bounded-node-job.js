import { spawn } from "node:child_process";

// Candidate limits: deliberately configurable; production calibration required.
export function runBoundedNodeJob(args, label, {
  timeoutMs = 30 * 60_000, heartbeatMs = 30_000, graceMs = 10_000,
  cwd = process.cwd(), log = console.log, warn = console.warn
} = {}) {
  for (const [key, value] of Object.entries({timeoutMs, heartbeatMs, graceMs})) {
    if (!Number.isSafeInteger(value) || value <= 0 || value > 2_147_483_647) {
      throw new RangeError("invalid_job_budget:" + key);
    }
  }
  return new Promise(resolve => {
    const started = Date.now();
    let timedOut = false, error = null, escalation, deadline, heartbeat;
    let child;
    log("[daily-cycle] node-job:start", {label, script: args[0], timeoutMs});
    try {
      child = spawn(process.execPath, args, {cwd, stdio: "inherit", windowsHide: true});
    } catch (e) {
      resolve({status: null, error: String(e.message || e)});
      return;
    }
    child.once("error", e => { error = String(e.message || e); });
    child.once("close", (status, signal) => {
      clearTimeout(deadline);
      clearTimeout(escalation);
      clearInterval(heartbeat);
      const elapsedMs = Date.now() - started;
      const failure = timedOut ? "job_timeout" : error || (status !== 0 || signal ? "job_exit:" + (signal || status) : null);
      const result = {status: failure ? (status === 0 ? null : status) : 0, signal, elapsedMs, timedOut, ...(failure ? {error: failure} : {})};
      (failure ? warn : log)("[daily-cycle] node-job:" + (failure ? "failed" : "done"), {label, ...result});
      resolve(result);
    });
    heartbeat = setInterval(() => log("[daily-cycle] node-job:heartbeat", {label, elapsedMs: Date.now() - started, pid: child.pid}), heartbeatMs);
    deadline = setTimeout(() => {
      timedOut = true;
      warn("[daily-cycle] node-job:timeout", {label, timeoutMs});
      child.kill("SIGTERM");
      escalation = setTimeout(() => child.kill("SIGKILL"), graceMs);
    }, timeoutMs);
  });
}
