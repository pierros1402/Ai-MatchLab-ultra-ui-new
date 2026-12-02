import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {captureHistoricalFeed,replayHistoricalFeed} from "./isolated-historical-feed-evidence.js";
import {replaySettlementFeed} from "./isolated-settlement-feed-evidence.js";
const day="2026-12-01",observed="2026-12-02T08:00:00.000Z";
const row="AA÷native123¬AE÷Home¬AF÷Away¬AD÷"+Date.parse(day+"T12:00:00Z")/1000+"¬AB÷3¬AG÷2¬AH÷1";
const capture=async(text=row)=>captureHistoricalFeed({day,now:()=>new Date(observed),fetchImpl:async(url,options)=>{
 assert.equal(url,"https://2.flashscore.ninja/2/x/feed/f_1_-1_3_en_1");assert.equal(options.redirect,"error");
 return new Response(text,{status:200});
}});
test("historical capture preserves actual observation time and raw bytes without settlement authority",async()=>{
 const e=await capture();assert.equal(e.dayKey,day);assert.equal(e.observedAt,observed);assert.equal(e.requestedOffset,-1);
 assert.equal(e.sha256,createHash("sha256").update(row).digest("hex"));
 assert.deepEqual(e.authority,{productionWrite:false,publication:false,settlement:false});
 assert.equal(replayHistoricalFeed(e,day).dayRows[0].matchId,"native123");
 assert.throws(()=>replaySettlementFeed(e,day),/invalid_evidence/);
});
test("historical replay rejects tampered clocks, offset, source, authority and bytes",async()=>{
 const e=await capture();
 for(const patch of [{observedAt:day+"T08:00:00.000Z"},{requestedOffset:0},{url:e.url.replace("-1","0")},{authority:{...e.authority,settlement:true}},{sha256:"0".repeat(64)},{dayKey:"2026-12-02"}]){
  assert.throws(()=>replayHistoricalFeed({...e,...patch},day),/isolated_historical_feed:/);
 }
 await assert.rejects(capture(row+"¬AG÷0"),/duplicate_wire_key/);
 await assert.rejects(capture(row.replace(String(Date.parse(day+"T12:00:00Z")/1000),String(Date.parse("2026-12-02T12:00:00Z")/1000))),/no_target_day_observations/);
 await assert.rejects(captureHistoricalFeed({day,now:()=>new Date(day+"T12:00:00Z"),fetchImpl:()=>{throw Error("must not fetch");}}),/unsupported_historical_offset/);
 const times=[new Date("2026-12-01T21:59:59.000Z"),new Date("2026-12-01T22:00:01.000Z")];
 await assert.rejects(captureHistoricalFeed({day:"2026-11-30",now:()=>times.shift(),fetchImpl:async()=>new Response(row)}),/unsupported_historical_offset/);
});
