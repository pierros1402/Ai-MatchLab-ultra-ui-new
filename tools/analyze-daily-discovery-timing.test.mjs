import test from "node:test";
import assert from "node:assert/strict";
import {analyzeDailyDiscoveryTiming, analyzeDiscoveryArchiveTiming} from "./analyze-daily-discovery-timing.mjs";
const line=(time,message)=>"2026-12-05T"+time+"Z "+message;
const start=line("13:45:47.4791393","[daily-cycle] discoverWindow:start");
const end=line("14:44:53.6044469","[daily-cycle] discoverWindow:done");
const pairs=[
["13:47:04.4884137","13:57:41.3321416","2026-12-04"],
["13:59:54.7143848","14:17:26.1663464","2026-12-05"],
["14:19:46.0727611","14:34:44.6953256","2026-12-06"],
["14:35:48.5654898","14:44:53.6043708","2026-12-07"]];
const build=(phase,time,day)=>line(time,"[ingest] auto value build:"+phase+" { dayKey: '"+day+"' }");
const events=pairs.flatMap(([a,b,d])=>[build("start",a,d),build("done",b,d)]);
test("reproduces actual incident timing from the exact observed boundary lines",()=>{
 const r=analyzeDailyDiscoveryTiming([start,...events,end].join("\n"));
 assert.equal(r.windows.length,1);
 assert.equal(r.windows[0].measured,true);
 assert.equal(r.windows[0].totalMs,3546125);
 assert.equal(r.windows[0].valueMs,3131958);
 assert.equal(r.windows[0].otherMs,414167);
 assert.equal(r.windows[0].builds.length,4);
 assert.equal(r.stallProven,false);
 assert.equal(r.resumeAuthorized,false);
});
test("truncated prefix cannot prove completed window or stall",()=>{
 const r=analyzeDailyDiscoveryTiming([start,...events.slice(0,3)].join("\n"));
 assert.equal(r.windows.length,0);
 assert.equal(r.incompleteWindow.pendingDay,"2026-12-05");
 assert.equal(r.incompleteWindow.completedBuilds,1);
 assert.equal(r.stallProven,false);
});
test("mismatched and overlapping build markers invalidate attribution",()=>{
 for(const bad of [
 [events[0],events[3]],
 [events[0],events[2],events[3]],
 [events[1]],
 [events[0]]
 ]) {
 const r=analyzeDailyDiscoveryTiming([start,...bad,end].join("\n"));
 assert.equal(r.windows[0].measured,false);
 }
});

const archiveRows=[
 ["13:57:41.3312769","2026-12-04",1796478674804,156542],
 ["14:17:26.1656202","2026-12-05",1796479874465,159762],
 ["14:34:44.6945702","2026-12-06",1796480912854,161966],
 ["14:44:53.6035912","2026-12-07",1796481521421,162680]
];
const receipt=([time,day,ms,count],run="47521839860",attempt="1")=>line(time,"[history-preservation] durable "+JSON.stringify({ok:true,reused:true,archiveCommit:"a".repeat(40),fileCount:count,manifestPath:`checkpoints/${day}/${run}/${attempt}/plan-a-value-built-${ms}-1/manifest.json`}));
const archiveLog=rows=>[start,...pairs.flatMap(([a,b,d],i)=>[build("start",a,d),...(rows[i]||[]),build("done",b,d)]),end].join("\n");
const binding={runId:"47521839860"};
test("attributes observed archive receipt intervals without claiming authority",()=>{
 const r=analyzeDiscoveryArchiveTiming(archiveLog(archiveRows.map(x=>[receipt(x)])),binding);
 const w=r.windows[0];
 assert.equal(w.archiveMeasured,true);
 assert.equal(w.archiveMs,1502249);
 assert.equal(w.nonArchiveValueMs,1629709);
 assert.deepEqual(w.builds.map(b=>b.archive.ms),[386527,371700,371840,372182]);
 assert.equal(r.resumeAuthorized,false);
 assert.equal(r.publicationAuthorized,false);
});
test("missing, duplicate, foreign run, wrong attempt and outside-build receipts stay unmeasured",()=>{
 const good=archiveRows.map(x=>[receipt(x)]);
 for(const bad of [[],[good[0][0],good[0][0]],[receipt(archiveRows[0],"999")],[receipt(archiveRows[0],"47521839860","2")],[receipt(["13:57:41.3312769","2026-12-04",1796470000000,156542])]]) {
  const w=analyzeDiscoveryArchiveTiming(archiveLog([bad,...good.slice(1)]),binding).windows[0];
  assert.equal(w.archiveMeasured,false);
  assert.equal(w.archiveMs,null);
  assert.equal(w.nonArchiveValueMs,null);
 }
});
test("archive attribution requires an explicit run binding",()=>{
 assert.throws(()=>analyzeDiscoveryArchiveTiming("",{}),/daily_archive_timing_run_binding_invalid/);
});
