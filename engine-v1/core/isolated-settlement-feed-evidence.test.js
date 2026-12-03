import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {replaySettlementFeed,verifySettlementFeedSource} from "./isolated-settlement-feed-evidence.js";
const day="2026-12-01",kickoffUtc=day+"T12:00:00.000Z";
const row="AA÷native123¬AE÷Home¬AF÷Away¬AD÷"+Date.parse(kickoffUtc)/1000+"¬AB÷3¬AG÷2¬AH÷1";
function evidence(text){
 const bytes=Buffer.from(text);
 return {schema:"ai-matchlab.isolated-settlement-feed.v1",dayKey:day,provider:"flashscore",requestedOffset:0,
 url:"https://2.flashscore.ninja/2/x/feed/f_1_0_3_en_1",httpStatus:200,observedAt:day+"T15:00:00.000Z",bytes:bytes.length,
 sha256:createHash("sha256").update(bytes).digest("hex"),contentBase64:bytes.toString("base64")};
}
const payload={source:"flashscore_same_day_exact_team_match",scoreHome:2,scoreAway:1,sources:[{provider:"flashscore",providerMatchId:"native123",kickoffUtc,home:"Home",away:"Away"}]};
test("raw feed replay binds all native observations before deduplication",()=>{
 const observations=replaySettlementFeed(evidence(row+"~"+row),day);
 assert.equal(verifySettlementFeedSource(payload,observations,day).observationCount,2);
 assert.throws(()=>verifySettlementFeedSource(payload,replaySettlementFeed(evidence(row+"~"+row.replace("AG÷2","AG÷0")),day),day),/native_observation_conflict/);
 assert.throws(()=>replaySettlementFeed(evidence(row+"¬AG÷0"),day),/duplicate_wire_key/);
 assert.throws(()=>replaySettlementFeed({...evidence(row),sha256:"0".repeat(64)},day),/digest_mismatch/);
 assert.throws(()=>verifySettlementFeedSource(payload,replaySettlementFeed(evidence(row.replace("AB÷3","AB÷1")),day),day),/native_observation_conflict/);
 assert.equal(verifySettlementFeedSource({...payload,source:"canonical_flashscore_terminal_final"},observations,day).verified,false);
});
