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
test("partial feed rejected and not cached",async()=>{
  let calls=0;
  const get=createFlashscoreFixtureWindow({now,fetchFixtures:async()=>{calls++;return calls===1?{rows,attempts:[{offset:0,ok:true}]}:full();}});
  await assert.rejects(get("2026-12-04"),/incomplete_window/);
  assert.equal((await get("2026-12-04")).rows.length,1);
  assert.equal(calls,2);
});
test("uncovered live dates are not represented as empty results",async()=>{
  const get=createFlashscoreFixtureWindow({now,fetchFixtures:async()=>{throw Error("unexpected fetch");}});
  for(const d of ["2026-12-02","2026-12-06"])await assert.rejects(get(d),/outside_live_window/);
  await assert.rejects(get("2026-02-30"),/invalid_day/);
});
