import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {recoverIntradayCoverageDay} from "./recover-intraday-coverage-day.js";
const day="2026-12-04";
const now=()=>new Date("2026-12-04T08:00:00Z");
test("current day recovers after independent discovery without downstream or admission writes",async()=>{
  const calls=[];
  const result=await recoverIntradayCoverageDay(day,{now,
    discover:async d=>{calls.push(["discover",d]);return {reason:"existing_discovery_retained"};},
    recover:async(d,opts)=>{calls.push(["recover",d,opts]);return {ok:true};}
  });
  assert.equal(result.ok,true);
  assert.deepEqual(calls,[["discover",day],["recover",day,{refreshDownstreamAfterCanonicalChange:false,writeLeagueAdmission:false,updateLatest:false}]]);
});
test("historical and future days never call discovery or acquisition",async()=>{
  const forbidden=()=>{throw Error("unexpected call");};
  for(const d of ["2026-12-03","2026-12-05"]){
    const r=await recoverIntradayCoverageDay(d,{now,discover:forbidden,recover:forbidden});
    assert.equal(r.skipped,true);assert.equal(r.ok,false);
  }
  await assert.rejects(recoverIntradayCoverageDay("2026-02-30",{now,discover:forbidden,recover:forbidden}),/invalid_day/);
});
test("incomplete discovery and day rollover never authorize acquisition",async()=>{
  const forbidden=()=>{throw Error("unexpected acquisition");};
  const failed=await recoverIntradayCoverageDay(day,{now,discover:async()=>({reason:"complete_provider_feed_required"}),recover:forbidden});
  assert.equal(failed.reason,"independent_discovery_unavailable");
  let reads=0;
  const rolled=await recoverIntradayCoverageDay(day,{now:()=>new Date(reads++===0?"2026-12-04T21:59:00Z":"2026-12-04T22:01:00Z"),discover:async()=>({reason:"current_day_discovery_recovered"}),recover:forbidden});
  assert.equal(rolled.reason,"coverage_day_rolled_over");
});
test("residual coverage remains explicitly incomplete",async()=>{
  const result=await recoverIntradayCoverageDay(day,{now,discover:async()=>({reason:"current_day_discovery_recovered"}),recover:async()=>({ok:false,stillBroken:[{slug:"egy.2"}]})});
  assert.equal(result.ok,false);assert.equal(result.skipped,false);assert.equal(result.recovery.stillBroken.length,1);
});
test("workflow recovery precedes authoritative truth checkpoint under the existing writer slot",()=>{
  const s=fs.readFileSync(new URL("../../.github/workflows/intraday-deploy-snapshot-refresh.yml",import.meta.url),"utf8");
  const order=["Recheck higher-priority writers after slot acquisition","Reconcile exact primary provider kickoff evidence","Recover current-day independent fixture coverage","Refresh authoritative intraday truth checkpoint","Persist authoritative intraday truth checkpoint","Run intraday snapshot refresh"].map(x=>s.indexOf(x));
  assert.ok(order.every(x=>x>=0));assert.deepEqual(order,[...order].sort((a,b)=>a-b));
  assert.match(s,/run: node \.\/engine-v1\/jobs\/recover-intraday-coverage-day\.js "\$DAY_KEY"/);
  assert.match(s,/git add "data\/canonical-fixtures\/\$\{DAY_KEY\}\/"/);
});
