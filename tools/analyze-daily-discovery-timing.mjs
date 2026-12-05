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
if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const file=process.argv[2];
  if (!file) throw Error("daily_timing_log_path_required");
  console.log(JSON.stringify(analyzeDailyDiscoveryTiming(fs.readFileSync(file,"utf8")),null,2));
}
