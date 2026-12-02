import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {planRetrospectiveAdmission} from "./isolated-retrospective-admission.js";
import {buildRetrospectiveNativeProjection} from "./isolated-retrospective-native-projection.js";
const day="2026-12-01",kickoffUtc=day+"T12:00:00.000Z";
const row=(canonicalId,native)=>({canonicalId,dayKey:day,leagueSlug:"test.1",kickoffUtc,providerIds:{flashscore:native},providerTeamIds:{flashscore:{home:"H",away:"A"}},status:"PRE"});
const rows=[row("held","hold1234"),row("new","good1234"),row("existing","keep1234"),{...row("conflict","conf1234"),status:"FT",scoreHome:0,scoreAway:0},row("missing","none1234")];
const reportBytes=Buffer.from(JSON.stringify({schema:"ai-matchlab.exact-provider-conflict-report.v1",dayKey:day,status:"BLOCKED_PENDING_EVIDENCE",writeRequested:false,writesApplied:0,candidateWriteCount:0,runErrors:[],authority:{canonicalIdentityMutation:false,fixtureSuppression:false,publication:false},fixtureQuarantineCandidates:[{canonicalId:"held",disposition:"HOLD_FOR_INDEPENDENT_EVIDENCE",errors:[{canonicalId:"held",error:"independent_provider_observation_conflict",providerFixtureId:"hold1234"}]}]}));
const wire=id=>"AA÷"+id+"¬AE÷Home¬AF÷Away¬PX÷H¬PY÷A¬AD÷"+Date.parse(kickoffUtc)/1000+"¬AB÷3¬AG÷2¬AH÷1";
function evidence(raw){const bytes=Buffer.from(raw);return {schema:"ai-matchlab.isolated-historical-feed.v1",dayKey:day,provider:"flashscore",observationKind:"retrospective_provider_response",requestedOffset:-1,url:"https://2.flashscore.ninja/2/x/feed/f_1_-1_3_en_1",httpStatus:200,requestStartedAt:"2026-12-02T08:00:00.000Z",observedAt:"2026-12-02T08:00:01.000Z",bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex"),contentBase64:bytes.toString("base64"),authority:{productionWrite:false,publication:false,settlement:false}};}
const input={day,reportBytes,rows,existingFinals:new Map([["existing",Buffer.from("immutable")]]),evidence:evidence(["hold1234","good1234","keep1234","conf1234"].map(wire).join("~"))};

test("native monotonic projection transitions only admitted rows and freezes every other row",()=>{
 const plan=planRetrospectiveAdmission(input),before=JSON.stringify(rows);
 const result=buildRetrospectiveNativeProjection({plan,input});
 assert.equal(result.changedCount,1);
 assert.equal(result.rows.find(r=>r.canonicalId==="new").status,"FT");
 assert.equal(result.rows.find(r=>r.canonicalId==="new").scoreHome,2);
 assert.equal(result.boundary.protectedCanonicalIds.length,4);
 assert.equal(JSON.stringify(rows),before);
 assert.equal(result.boundary.verifyCandidateRows(result.rows).ok,true);
 for(const id of result.boundary.protectedCanonicalIds){
  const altered=structuredClone(result.rows);altered.find(r=>r.canonicalId===id).scoreHome=99;
  assert.throws(()=>result.boundary.verifyCandidateRows(altered));
 }
 assert.throws(()=>result.boundary.verifyCandidateRows(result.rows.slice(1)));
 assert.equal(result.authority.productionWrite,false);
});
test("native projection refuses conflicting provider identity even when admission plan accepts it",()=>{
 const modified={...input,rows:rows.map(r=>r.canonicalId==="new"?{...r,providerTeamIdentityConflict:true}:r)};
 const plan=planRetrospectiveAdmission(modified);
 assert.throws(()=>buildRetrospectiveNativeProjection({plan,input:modified}),/provider_identity_conflict/);
});
