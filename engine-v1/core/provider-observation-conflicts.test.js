import test from "node:test";
import assert from "node:assert/strict";
import { classifyProviderObservations } from "./provider-observation-conflicts.js";
import { fetchFlashscoreFixtures } from "../odds/flashscore-fixtures-source.js";

const row = {providerFixtureId:"event-1", competitionId:"league-1", homeTeamId:"home-1", awayTeamId:"away-1", kickoffUtc:"2026-12-01T12:00:00Z"};

test("identical repeated observations are accepted regardless of equivalent timestamp representation", () => {
  const result = classifyProviderObservations([row, {...row, kickoffUtc:"2026-12-01T14:00:00+02:00"}]);
  assert.equal(result.accepted.size,1);
  assert.equal(result.conflicts.size,0);
});
test("ordered identity, competition and clock disagreements never select a winner", () => {
  for (const mutation of [{homeTeamId:row.awayTeamId,awayTeamId:row.homeTeamId},{competitionId:"different"},{kickoffUtc:"2026-12-01T13:00:00Z"},{homeTeamId:"different"}]) {
    const bad={...row,...mutation};
    for (const inputs of [[row,bad,row],[bad,row,row]]) {
      const result=classifyProviderObservations(inputs);
      assert.equal(result.accepted.size,0);
      assert.equal(result.conflicts.get(row.providerFixtureId).observations.length,3);
    }
  }
});
test("incomplete observations and identical native sides fail closed without rejecting unrelated fixtures", () => {
  const good={...row,providerFixtureId:"event-2"};
  for(const mutation of [{homeTeamId:null},{awayTeamId:""},{competitionId:null},{kickoffUtc:"invalid"},{awayTeamId:row.homeTeamId}]) {
    const result=classifyProviderObservations([{...row,...mutation},good]);
    assert.deepEqual([...result.accepted.keys()],["event-2"]);
    assert.equal(result.conflicts.size,1);
  }
  assert.throws(()=>classifyProviderObservations([{...row,providerFixtureId:""}]),/provider_fixture_id_required/);
});
test("adapter retains all requested observations while preserving legacy first-row output", async () => {
  const original=globalThis.fetch;
  try {
    globalThis.fetch=async()=>({ok:true,status:200,text:async()=> "ZA÷Country: League¬ZE÷league-1~AA÷event-1¬AE÷Home¬AF÷Away¬PX÷home-1¬PY÷away-1¬AD÷1796126400~AA÷event-1¬AE÷Away¬AF÷Home¬PX÷away-1¬PY÷home-1¬AD÷1796126400"});
    const legacy=await fetchFlashscoreFixtures({offsets:[0]});
    assert.equal(legacy.rows.length,1);
    assert.equal("observations" in legacy,false);
    const strict=await fetchFlashscoreFixtures({offsets:[0,1],preserveObservations:true});
    assert.equal(strict.rows.length,1);
    assert.equal(strict.observations.length,4);
    assert.deepEqual(strict.observations.map(r=>r.requestedOffset),[0,0,1,1]);
    assert.equal(strict.observations[1].homeProviderTeamId,"away-1");
  } finally {globalThis.fetch=original;}
});
