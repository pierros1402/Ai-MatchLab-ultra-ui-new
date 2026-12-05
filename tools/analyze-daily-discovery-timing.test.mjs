import test from "node:test";
import assert from "node:assert/strict";
import {analyzeDailyDiscoveryTiming} from "./analyze-daily-discovery-timing.mjs";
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
