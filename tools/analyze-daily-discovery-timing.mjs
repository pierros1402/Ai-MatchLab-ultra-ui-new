// Read-only analysis of a downloaded GitHub Actions Daily job log.
// Distinguish measured completed intervals from incomplete log prefixes.
import fs from "node:fs";
import { pathToFileURL } from "node:url";
export function analyzeDailyDiscoveryTiming(log) {
  if (typeof log !== "string") throw Error("daily_timing_log_invalid");
  const windows = [];
  let current = null;
  const issues = [];
  const stamp = /^\uFEFF?(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z) /;
  for (const line of log.split(/\r?\n/)) {
    const m = stamp.exec(line);
    if (!m) continue;
    const at = Date.parse(m[1]);
    if (!Number.isFinite(at)) continue;
    const payload = line.slice(m[0].length);
    if (/^\[daily-cycle\] discoverWindow:start\s*$/.test(payload)) {
      if (current) { issues.push("overlapping_discovery_window"); current = null; }
      current = {startAt:m[1],startMs:at,builds:[],pending:null,invalid:false};
    } else if (current && /^\[daily-cycle\] discoverWindow:done\s*$/.test(payload)) {
      if (current.pending || at < current.startMs) current.invalid = true;
      const totalMs = at-current.startMs;
      const valueMs = current.builds.reduce((sum,x)=>sum+x.ms,0);
      if (valueMs > totalMs) current.invalid = true;
      windows.push({startAt:current.startAt,endAt:m[1],totalMs,
        builds:current.builds,valueMs,otherMs:totalMs-valueMs,
        measured:!current.invalid,publicationAuthorized:false});
      current = null;
    } else if (current) {
      const event = /^\[ingest\] auto value build:(start|done) \{ dayKey: '(\d{4}-\d{2}-\d{2})' \}\s*$/.exec(payload);
      if (!event) continue;
      const [,phase,dayKey] = event;
      if (phase==="start") {
        if (current.pending || at<current.startMs || (current.builds.length && at<current.builds.at(-1).endMs)) current.invalid=true;
        current.pending={dayKey,startAt:m[1],startMs:at};
      } else {
        const p=current.pending;
        if (!p || p.dayKey!==dayKey || at<p.startMs) {current.invalid=true; continue;}
        current.builds.push({...p,endAt:m[1],endMs:at,ms:at-p.startMs});
        current.pending=null;
      }
    }
  }
  if (current) issues.push("discovery_window_incomplete");
  return {schema:"ai-matchlab.daily-discovery-timing.v1",windows,issues,
    incompleteWindow:current?{startAt:current.startAt,completedBuilds:current.builds.length,pendingDay:current.pending?.dayKey??null}:null,
    stallProven:false,resumeAuthorized:false,publicationAuthorized:false};
}
// Attribute the archive interval only when the exact successful receipt is
// unambiguous and its embedded checkpoint start falls inside the build.
// Wall-clock estimate, not proof of durable bytes or permission to skip work.
export function analyzeDiscoveryArchiveTiming(log, {runId, attempt = "1"} = {}) {
  if (!/^\d+$/.test(String(runId)) || !/^\d+$/.test(String(attempt))) throw Error("daily_archive_timing_run_binding_invalid");
  const discovery = analyzeDailyDiscoveryTiming(log);
  const receipts = [];
  for (const line of log.split(/\r?\n/)) {
    const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z) \[history-preservation\] durable (\{.*\})\s*$/.exec(line);
    if (!m) continue;
    let v;
    try { v = JSON.parse(m[2]); } catch { continue; }
    const p = /^checkpoints\/(\d{4}-\d{2}-\d{2})\/(\d+)\/(\d+)\/plan-a-value-built-(\d+)-\d+\/manifest\.json$/.exec(v?.manifestPath || "");
    if (!p || p[2] !== String(runId) || p[3] !== String(attempt) || v.ok !== true ||
        typeof v.reused !== "boolean" || !/^[a-f0-9]{40}$/.test(v.archiveCommit || "") ||
        !Number.isSafeInteger(v.fileCount) || v.fileCount < 1) continue;
    const startMs = Number(p[4]), endMs = Date.parse(m[1]);
    if (!Number.isSafeInteger(startMs) || !Number.isFinite(endMs) || endMs < startMs) continue;
    receipts.push({dayKey:p[1],startMs,endMs,fileCount:v.fileCount,reused:v.reused,archiveCommit:v.archiveCommit});
  }
  const windows = discovery.windows.map(w => {
    const builds = w.builds.map(b => {
      const matches = receipts.filter(r => r.dayKey === b.dayKey && r.endMs >= b.startMs && r.endMs <= b.endMs);
      const r = matches.length === 1 && matches[0].startMs >= b.startMs ? matches[0] : null;
      return {...b, archive: w.measured && r ? {...r,ms:r.endMs-r.startMs} : null};
    });
    const measured = w.measured && builds.length > 0 && builds.every(b=>b.archive !== null);
    const archiveMs = measured ? builds.reduce((s,b)=>s+b.archive.ms,0) : null;
    return {...w,builds,archiveMeasured:measured,archiveMs,nonArchiveValueMs:measured?w.valueMs-archiveMs:null};
  });
  return {schema:"ai-matchlab.daily-discovery-archive-timing.v1",runId:String(runId),attempt:String(attempt),
    windows,issues:discovery.issues,resumeAuthorized:false,publicationAuthorized:false};
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const file=process.argv[2];
  if (!file) throw Error("daily_timing_log_path_required");
  const log=fs.readFileSync(file,"utf8");
  const runId=process.argv[3];
  console.log(JSON.stringify(runId ? analyzeDiscoveryArchiveTiming(log,{runId,attempt:process.argv[4] || "1"}) : analyzeDailyDiscoveryTiming(log),null,2));
}
