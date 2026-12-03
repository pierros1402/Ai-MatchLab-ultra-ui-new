import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import {persistIsolatedSettlementEvidence as persist} from "./isolated-settlement-persistence.js";
const day="2026-12-01",kickoffUtc=day+"T12:00:00.000Z";
const bytes=Buffer.from("AA÷native123¬AE÷Home¬AF÷Away¬AD÷"+Date.parse(kickoffUtc)/1000+"¬AB÷3¬AG÷2¬AH÷1");
const sha=b=>createHash("sha256").update(b).digest("hex");
const feedEvidence={schema:"ai-matchlab.isolated-settlement-feed.v1",dayKey:day,provider:"flashscore",requestedOffset:0,
 url:"https://2.flashscore.ninja/2/x/feed/f_1_0_3_en_1",httpStatus:200,observedAt:day+"T15:00:00.000Z",
 bytes:bytes.length,sha256:sha(bytes),contentBase64:bytes.toString("base64")};
const row={canonicalId:"eligible",source:"flashscore",providerIds:{flashscore:"native123"},status:"FT",scoreHome:2,scoreAway:1,kickoffUtc,leagueSlug:"eng.1"};
const method="flashscore_same_day_exact_team_match";
const payload={schema:"ai-matchlab.verified-final-result.v1",verifiedFinalTruth:true,matchId:"eligible",dayKey:day,date:day,leagueSlug:"eng.1",
 scoreHome:2,scoreAway:1,homeScore:2,awayScore:1,scoreKey:"2-1",source:method,kickoffUtc,
 finalScore:{homeScore:2,awayScore:1,scoreKey:"2-1"},finalTruthVerdict:"verified_final_result",
 verification:{method,verdict:"verified_final_result"},settlement:{state:"verified_final_result"},sourceCount:1,independentSourceCount:1,
 sources:[{provider:"flashscore",providerMatchId:"native123",scoreHome:2,scoreAway:1,scoreKey:"2-1",kickoffUtc,home:"Home",away:"Away",finished:true,playedFinal:true,nonPlayedTerminal:false}]};
const name="data/final-results/"+day+"/eligible.json",buf=x=>Buffer.from(JSON.stringify(x));
test("retains only raw replay admitted exact final bytes, binds all parent evidence",()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"aiml-settlement-save-test-"));
 try{
  const args={day,baseCommit:"a".repeat(40),candidateCommit:"b".repeat(40),candidateTree:"c".repeat(40),
   truthManifestSha256:"d".repeat(64),reportBytes:buf({dayKey:day,status:"BLOCKED_PENDING_EVIDENCE",writesApplied:0,authority:{publication:false}}),
   feedEvidence,canonicalRows:[row],held:[],finals:new Map([[name,buf(payload)]]),outputDirectory:path.join(root,"out")};
  const result=persist(args);
  assert.equal(result.admittedCount,1);
  assert.deepEqual(fs.readFileSync(path.join(args.outputDirectory,"finals","eligible.json")),buf(payload));
  assert.equal(result.authority.publication,false);
  assert.throws(()=>persist(args),/invalid_input/);
  const fallback={...payload,source:"canonical_flashscore_terminal_final",
   verification:{...payload.verification,method:"canonical_flashscore_terminal_final"},
   sources:[{...payload.sources[0],canonicalId:"eligible",terminalObservedAt:day+"T14:00:00.000Z"}]};
  const held=persist({...args,finals:new Map([[name,buf(fallback)]]),outputDirectory:path.join(root,"held")});
  assert.equal(held.admittedCount,0);assert.equal(held.heldCount,1);
  assert.deepEqual(fs.readdirSync(path.join(root,"held","finals")),[]);
  assert.throws(()=>persist({...args,held:["eligible"],outputDirectory:path.join(root,"bad")}),/invalid_final/);
  assert.equal(fs.existsSync(path.join(root,"bad")),false);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
