import test from "node:test";
import assert from "node:assert/strict";
import { updateValueDataAlarm, dueValueDataResearch, planValueDataResearch, recordValueDataResearch } from "./value-data-alarm.js";
const now = Date.parse("2026-10-01T08:00Z");
const fixture = { canonicalId: "cid_alarm_a_20261001", leagueSlug: "test.1", kickoffUtc: "2026-10-01T10:00Z", homeTeam: "A", awayTeam: "B" };

test('capacity-limited research exposes every remaining due group and defaults to twelve',()=>{
 const rows=Array.from({length:15},(_,i)=>({...fixture,canonicalId:`cid_due_${i}`,leagueSlug:`due.${i}`}));
 const queue=updateValueDataAlarm(null,{dayKey:'2026-10-01',fixtures:rows,joinedIds:[],nowMs:now});
 const plan=planValueDataResearch(queue,now,2);
 assert.equal(plan.selected.length,2);assert.equal(plan.due.length,15);assert.equal(plan.deferredByCapacity.length,13);
 assert.equal(dueValueDataResearch(queue,now).length,12);
 assert.equal(new Set([...plan.selected,...plan.deferredByCapacity].map(t=>t.key)).size,15);
});
function update(q, fixtures = [fixture], joinedIds = [], nowMs = now, dayKey = "2026-10-01") {
  return updateValueDataAlarm(q, { dayKey, fixtures, joinedIds, nowMs });
}
test("data alarm survives day rollover and source success; only verified assessment consumption closes it", () => {
  let q = update(null);
  const task = dueValueDataResearch(q, now)[0];
  recordValueDataResearch(q, task, { status: "accepted", rows: 16 }, now);
  assert.equal(q.incidents[fixture.canonicalId].status, "PREMATCH_PREPARATION_OVERDUE");
  assert.equal(dueValueDataResearch(q, now + 60000).length, 0);
  q = update(q, [], [], now + 86400000, "2026-10-02");
  assert.ok(q.incidents[fixture.canonicalId]);
  assert.equal(dueValueDataResearch(q, now + 86400000).length, 1);
  q = update(q, [fixture], [], now + 86400000);
  assert.equal(q.incidents[fixture.canonicalId].status, "HISTORICAL_GAP_OPEN");
  q = update(q, [fixture], [fixture.canonicalId], now + 86400000);
  assert.equal(q.incidents[fixture.canonicalId].status, "RESOLVED");
  assert.equal(dueValueDataResearch(q, now + 86400000).length, 0);
  q = update(q); // A regression reopens the same incident, retaining its history.
  assert.equal(q.incidents[fixture.canonicalId].status, "PREMATCH_PREPARATION_OVERDUE");
  assert.equal(q.incidents[fixture.canonicalId].firstSeenAt, new Date(now).toISOString());
});
test("research is bounded, prioritizes upcoming deadlines, and escalates without dropping historical gaps", () => {
  let q = update(null, [{ ...fixture, canonicalId: "cid_alarm_old_20260930", leagueSlug: "old.1", kickoffUtc: "2026-09-30T10:00Z" }, fixture]);
  assert.equal(dueValueDataResearch(q, now, 1)[0].incidents[0].canonicalId, fixture.canonicalId);
  const task = dueValueDataResearch(q, now, 1)[0];
  for (let i = 0; i < 3; i++) recordValueDataResearch(q, task, { status: "failed" }, now + i * 86400000);
  assert.equal(q.research[task.key].status, "ESCALATED_SOURCE_VALIDATION_REQUIRED");
  assert.equal(Object.keys(q.incidents).length, 2);
  assert.throws(() => update(q, [{ ...fixture, leagueSlug: "../bad" }]), /identity/);
  assert.throws(() => update({ schema: "broken" }), /queue/);
});

test("urgent evidence retries cannot sleep past kickoff or starve other due leagues", () => {
  const other = { ...fixture, canonicalId: "cid_alarm_b_20261001", leagueSlug: "second.1", kickoffUtc: "2026-10-01T11:00Z" };
  let q = update(null, [fixture, other]);
  const first = dueValueDataResearch(q, now, 1)[0];
  q.research[first.key] = { attempts: 12, lastAttemptAt: new Date(now - 3600000).toISOString(), nextAttemptAt: new Date(now + 86400000).toISOString() };
  const due = dueValueDataResearch(q, now, 2);
  assert.equal(due.length, 2, "legacy long backoff must be capped when kickoff is near");
  assert.equal(due[0].incidents[0].leagueSlug, "second.1", "never-attempted urgent league must not starve");
  recordValueDataResearch(q, first, { status: "failed" }, now);
  assert.equal(Date.parse(q.research[first.key].nextAttemptAt) - now, 15 * 60000);
  assert.equal(dueValueDataResearch(q, now + 60000, 2).length, 1, "the rate limit still applies");
});

test("early fixture acquisition keeps a bounded slot while urgent failures recur", () => {
  const rows = [fixture, { ...fixture, canonicalId: "cid_urgent_two", leagueSlug: "urgent.2" },
    { ...fixture, canonicalId: "cid_early_one", leagueSlug: "early.1", kickoffUtc: "2026-10-06T10:00Z" },
    { ...fixture, canonicalId: "cid_early_two", leagueSlug: "early.2", kickoffUtc: "2026-10-07T10:00Z" }];
  const q = update(null, rows);
  const first = dueValueDataResearch(q, now, 2);
  assert.equal(first.length, 2);
  assert.equal(first[0].incidents[0].leagueSlug, "test.1");
  assert.equal(first[1].incidents[0].leagueSlug, "early.1");
  recordValueDataResearch(q, first[1], { status: "failed" }, now);
  const next = dueValueDataResearch(q, now + 60000, 2);
  assert.equal(next[1].incidents[0].leagueSlug, "early.2");
  assert.equal(dueValueDataResearch(q, now + 60000, 1)[0].incidents[0].leagueSlug, "test.1");
});


test("imminent kickoff outranks an unattempted later urgent league", () => {
  const close={...fixture,kickoffUtc:"2026-10-01T08:30Z"};
  const later={...fixture,canonicalId:"cid_later",leagueSlug:"later.1",kickoffUtc:"2026-10-01T12:00Z"};
  const q=update(null,[close,later]);
  const first=dueValueDataResearch(q,now,1)[0];
  recordValueDataResearch(q,first,{status:"failed"},now-30*60000);
  assert.equal(dueValueDataResearch(q,now,1)[0].key,first.key);
});

test("early preparation cannot displace an imminent fixture at full capacity",()=>{
  const rows=[
    {...fixture,kickoffUtc:"2026-10-01T08:30Z"},
    {...fixture,canonicalId:"cid_close_two",leagueSlug:"close.2",kickoffUtc:"2026-10-01T09:00Z"},
    {...fixture,canonicalId:"cid_early_three",leagueSlug:"early.3",kickoffUtc:"2026-10-06T10:00Z"},
    {...fixture,canonicalId:"cid_old",leagueSlug:"old.1",kickoffUtc:"2026-09-30T10:00Z"}
  ];
  const q=update(null,rows);
  const plan=planValueDataResearch(q,now,2);
  assert.deepEqual(plan.selected.map(t=>t.incidents[0].canonicalId),["cid_alarm_a_20261001","cid_close_two"]);
  assert.equal(plan.deferredByCapacity.length,2);
  assert.equal(Object.keys(q.incidents).length,4);
});

test("imminent priority never bypasses retry cooldown",()=>{
  const q=update(null,[{...fixture,kickoffUtc:"2026-10-01T08:30Z"}]);
  recordValueDataResearch(q,dueValueDataResearch(q,now,1)[0],{status:"failed"},now);
  assert.equal(dueValueDataResearch(q,now+60000,1).length,0);
  assert.equal(dueValueDataResearch(q,now+15*60000,1).length,1);
});

test("capacity-deferred future team obligation survives rollover and shortens league backoff without bypassing cooldown",()=>{
 const f={...fixture,kickoffUtc:"2026-10-06T10:00Z"};
 let q=update(null,[f]);
 const task=dueValueDataResearch(q,now)[0];
 q.research[task.key]={attempts:12,lastAttemptAt:new Date(now).toISOString(),nextAttemptAt:new Date(now+86400000).toISOString()};
 q.teamHistoryObligations={"test.1|native01":{canonicalId:f.canonicalId,leagueSlug:f.leagueSlug,kickoffUtc:f.kickoffUtc,status:"OPEN_RESEARCH_REQUIRED"}};
 assert.equal(dueValueDataResearch(q,now+60000).length,0);
 assert.equal(dueValueDataResearch(q,now+900000).length,1);
 q=update(q,[],[],now+900000,"2026-10-02");
 assert.equal(dueValueDataResearch(q,now+900000).length,1);
 q.teamHistoryObligations["test.1|native01"].kickoffUtc="2026-10-07T10:00Z";
 assert.equal(dueValueDataResearch(q,now+900000).length,0);
 q.teamHistoryObligations["test.1|native01"].kickoffUtc=f.kickoffUtc;
 q.incidents[f.canonicalId].status="RESOLVED";
 assert.equal(dueValueDataResearch(q,now+900000).length,0);
});
