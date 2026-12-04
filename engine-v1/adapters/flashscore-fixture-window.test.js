import test from "node:test";
import assert from "node:assert/strict";
import {createFlashscoreFixtureWindow} from "./registry.js";
const now=()=>new Date("2026-12-04T08:00:00Z");
const rows=[{matchId:"a",kickoffUtc:"2026-12-03T10:00Z"},{matchId:"b",kickoffUtc:"2026-12-03T23:00Z"},{matchId:"c",kickoffUtc:"2026-12-05T10:00Z"}];
const full=()=>({rows,attempts:[-1,0,1,2].map(offset=>({offset,ok:true}))});
test("shared complete live window includes previous offset and exact Athens day",async()=>{
  let calls=0;
  const get=createFlashscoreFixtureWindow({now,fetchFixtures:async({offsets})=>{calls++;assert.deepEqual(offsets,[-1,0,1,2]);return full();}});
  assert.deepEqual((await get("2026-12-03")).rows.map(r=>r.matchId),["a"]);
  assert.deepEqual((await get("2026-12-04")).rows.map(r=>r.matchId),["b"]);
  assert.deepEqual((await get("2026-12-05")).rows.map(r=>r.matchId),["c"]);
  assert.equal(calls,1);
});
test("partial feed rejected with bounded retry cooldown",async()=>{
  let calls=0, clock=Date.parse("2026-12-04T08:00:00Z");
  const get=createFlashscoreFixtureWindow({now:()=>new Date(clock),fetchFixtures:async()=>{calls++;return calls===1?{rows,attempts:[{offset:0,ok:true}]}:full();}});
  await assert.rejects(get("2026-12-04"),/incomplete_window/);
  await assert.rejects(get("2026-12-04"),/incomplete_window/);
  assert.equal(calls,1);
  clock+=60000;
  assert.equal((await get("2026-12-04")).rows.length,1);
  assert.equal(calls,2);
});
test("rolling horizon attempts aligned offsets and shares requests across days",async()=>{
  const calls=[];
  const get=createFlashscoreFixtureWindow({now,fetchFixtures:async({offsets})=>{
    calls.push(offsets);
    return {rows:[{matchId:"future",kickoffUtc:"2026-12-18T10:00Z"}],attempts:offsets.map(offset=>({offset,ok:true}))};
  }});
  await get("2026-12-06");await get("2026-12-07");await get("2026-12-08");
  assert.deepEqual(calls,[[1,2,3,4,5]]);
  assert.deepEqual((await get("2026-12-18")).rows.map(r=>r.matchId),["future"]);
  assert.deepEqual(calls[1],[13,14,15]);
});
test("unsupported future transport fails rather than certifying an empty slate",async()=>{
  const get=createFlashscoreFixtureWindow({now,fetchFixtures:async({offsets})=>({rows:[],attempts:offsets.map(offset=>({offset,ok:false}))})});
  await assert.rejects(get("2026-12-18"),/incomplete_window/);
});
test("dates outside configured acquisition horizon are rejected",async()=>{
  const get=createFlashscoreFixtureWindow({now,fetchFixtures:async()=>{throw Error("unexpected fetch");}});
  for(const d of ["2026-12-02","2026-12-19"])await assert.rejects(get(d),/outside_live_window/);
  await assert.rejects(get("2026-02-30"),/invalid_day/);
});
