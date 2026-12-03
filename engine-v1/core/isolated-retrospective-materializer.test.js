import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {planRetrospectiveAdmission} from "./isolated-retrospective-admission.js";
import {materializeRetrospectivePreview,verifyRetrospectivePreview} from "./isolated-retrospective-materializer.js";
const day="2026-12-01",kickoffUtc=day+"T12:00:00.000Z";
const row=(canonicalId,native)=>({canonicalId,dayKey:day,leagueSlug:"test.1",kickoffUtc,providerIds:{flashscore:native},providerTeamIds:{flashscore:{home:"H",away:"A"}},status:"PRE"});
const rows=[row("held","hold1234"),row("new","good1234"),row("existing","keep1234"),{...row("conflict","conf1234"),status:"FT",scoreHome:0,scoreAway:0},row("missing","none1234")];
const reportBytes=Buffer.from(JSON.stringify({schema:"ai-matchlab.exact-provider-conflict-report.v1",dayKey:day,status:"BLOCKED_PENDING_EVIDENCE",writeRequested:false,writesApplied:0,candidateWriteCount:0,runErrors:[],authority:{canonicalIdentityMutation:false,fixtureSuppression:false,publication:false},fixtureQuarantineCandidates:[{canonicalId:"held",disposition:"HOLD_FOR_INDEPENDENT_EVIDENCE",errors:[{canonicalId:"held",error:"independent_provider_observation_conflict",providerFixtureId:"hold1234"}]}]}));
const wire=id=>"AA÷"+id+"¬AE÷Home¬AF÷Away¬PX÷H¬PY÷A¬AD÷"+Date.parse(kickoffUtc)/1000+"¬AB÷3¬AG÷2¬AH÷1";
function evidence(raw){const bytes=Buffer.from(raw);return {schema:"ai-matchlab.isolated-historical-feed.v1",dayKey:day,provider:"flashscore",observationKind:"retrospective_provider_response",requestedOffset:-1,url:"https://2.flashscore.ninja/2/x/feed/f_1_-1_3_en_1",httpStatus:200,requestStartedAt:"2026-12-02T08:00:00.000Z",observedAt:"2026-12-02T08:00:01.000Z",bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex"),contentBase64:bytes.toString("base64"),authority:{productionWrite:false,publication:false,settlement:false}};}
const input={day,reportBytes,rows,existingFinals:new Map([["existing",Buffer.from("immutable")]]),evidence:evidence(["hold1234","good1234","keep1234","conf1234"].map(wire).join("~"))};

const digest=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
test("materialization preserves every original row and emits only admitted non-authoritative proposals",()=>{
 const plan=planRetrospectiveAdmission(input),before=JSON.stringify(rows);
 const preview=materializeRetrospectivePreview({plan,input});
 assert.equal(preview.rows.length,rows.length);
 assert.deepEqual(preview.rows.map(x=>x.row),rows);
 assert.deepEqual(preview.rows.filter(x=>x.proposedFinal).map(x=>x.canonicalId),["new"]);
 assert.equal(preview.finals[0].verifiedFinalTruth,false);
 assert.equal(preview.finals[0].authority.settlement,false);
 assert.equal(preview.preserved.length,1);
 assert.equal(JSON.stringify(rows),before);
 assert.equal(verifyRetrospectivePreview({preview,plan,input,expectedManifestSha256:digest(preview.manifest)}).proposedFinalCount,1);
});
test("receiver refuses coherent rehashing of changed finals, held rows, inventory and authority",()=>{
 const plan=planRetrospectiveAdmission(input),original=materializeRetrospectivePreview({plan,input});
 for(const mutate of [p=>{p.finals[0].scoreHome=9;p.manifest.finalsSha256=digest(p.finals);},
 p=>{p.rows[0].row.status="FT";p.manifest.rowsSha256=digest(p.rows);},
 p=>{p.preserved=[];p.manifest.preservedSha256=digest(p.preserved);},
 p=>{p.manifest.authority.productionWrite=true;} ]){
  const preview=structuredClone(original);mutate(preview);
  assert.throws(()=>verifyRetrospectivePreview({preview,plan,input,expectedManifestSha256:digest(preview.manifest)}),/semantic_replay_mismatch/);
 }
 assert.throws(()=>verifyRetrospectivePreview({preview:original,plan,input,expectedManifestSha256:"0".repeat(64)}),/manifest_digest/);
});
