import { spawn } from "node:child_process";
import { writeSync } from "node:fs";

// Candidate limits: deliberately configurable; production calibration required.
export function runBoundedNodeJob(args, label, {
  timeoutMs = 30 * 60_000, heartbeatMs = 30_000, graceMs = 10_000, closeGraceMs = 10_000,
  cwd = process.cwd(), log = console.log, warn = console.warn
} = {}) {
  for (const [key, value] of Object.entries({timeoutMs, heartbeatMs, graceMs, closeGraceMs})) {
    if (!Number.isSafeInteger(value) || value <= 0 || value > 2_147_483_647) {
      throw new RangeError("invalid_job_budget:" + key);
    }
  }
  return new Promise(resolve => {
    const started = Date.now();
    let timedOut = false, error = null, escalation, deadline, heartbeat, closeDeadline;
    let child, closed = false, closeStatus, closeSignal, escalationFinished = false;
    const groupMode = process.platform !== "win32";
    const signalJob = signal => {
      try {
        if (groupMode && child.pid) process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch (e) {
        if (e.code !== "ESRCH") {
          error = "job_signal_failed:" + (e.code || e.message);
          warn("[daily-cycle] node-job:signal-failed", {label, signal, error});
        }
      }
    };
    log("[daily-cycle] node-job:start", {label, script: args[0], timeoutMs});
    try {
      child = spawn(process.execPath, args, {cwd, stdio: "inherit", windowsHide: true, detached: groupMode});
    } catch (e) {
      resolve({status: null, error: String(e.message || e)});
      return;
    }
    child.once("error", e => { error = String(e.message || e); });
    const finish = () => {
      if (!closed || (timedOut && (!escalationFinished || error))) return;
      const status = closeStatus, signal = closeSignal;
      clearTimeout(deadline);
      clearTimeout(escalation);
      clearTimeout(closeDeadline);
      clearInterval(heartbeat);
      const elapsedMs = Date.now() - started;
      const failure = timedOut ? "job_timeout" : error || (status !== 0 || signal ? "job_exit:" + (signal || status) : null);
      const result = {status: failure ? (status === 0 ? null : status) : 0, signal, elapsedMs, timedOut, ...(failure ? {error: failure} : {})};
      (failure ? warn : log)("[daily-cycle] node-job:" + (failure ? "failed" : "done"), {label, ...result});
      resolve(result);
    };
    child.once("close", (status, signal) => {
      closed = true;
      closeStatus = status;
      closeSignal = signal;
      finish();
    });
    heartbeat = setInterval(() => log("[daily-cycle] node-job:heartbeat", {label, elapsedMs: Date.now() - started, pid: child.pid}), heartbeatMs);
    deadline = setTimeout(() => {
      timedOut = true;
      warn("[daily-cycle] node-job:timeout", {label, timeoutMs});
      signalJob("SIGTERM");
      escalation = setTimeout(() => {
        // The group may outlive its leader. Do not cancel escalation on leader exit.
        signalJob("SIGKILL");
        escalationFinished = true;
        // Missing close is an unknown writer state, never a recoverable job result.
        if (!closed || error) {
          closeDeadline = setTimeout(() => {
            try {
              writeSync(2, "[daily-cycle] node-job:termination-unconfirmed " + JSON.stringify({label, pid: child.pid, error}) + "\n");
            } finally {
              process.exit(1);
            }
          }, closeGraceMs);
        }
        finish();
      }, graceMs);
    }, timeoutMs);
  });
}
