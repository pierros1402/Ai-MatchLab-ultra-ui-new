import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {planRetrospectiveAdmission} from "./isolated-retrospective-admission.js";
import {buildRetrospectiveNativeProjection} from "./isolated-retrospective-native-projection.js";
import {buildRetrospectiveSettlement,verifyRetrospectiveSettlement} from "./isolated-retrospective-settlement.js";
const day="2026-12-01",kickoffUtc=day+"T12:00:00.000Z";
const row=(canonicalId,native)=>({canonicalId,dayKey:day,leagueSlug:"test.1",kickoffUtc,providerIds:{flashscore:native},providerTeamIds:{flashscore:{home:"H",away:"A"}},status:"PRE"});
const rows=[row("held","hold1234"),row("new","good1234"),row("existing","keep1234"),{...row("conflict","conf1234"),status:"FT",scoreHome:0,scoreAway:0},row("missing","none1234")];
const reportBytes=Buffer.from(JSON.stringify({schema:"ai-matchlab.exact-provider-conflict-report.v1",dayKey:day,status:"BLOCKED_PENDING_EVIDENCE",writeRequested:false,writesApplied:0,candidateWriteCount:0,runErrors:[],authority:{canonicalIdentityMutation:false,fixtureSuppression:false,publication:false},fixtureQuarantineCandidates:[{canonicalId:"held",disposition:"HOLD_FOR_INDEPENDENT_EVIDENCE",errors:[{canonicalId:"held",error:"independent_provider_observation_conflict",providerFixtureId:"hold1234"}]}]}));
const wire=id=>"AA÷"+id+"¬AE÷Home¬AF÷Away¬PX÷H¬PY÷A¬AD÷"+Date.parse(kickoffUtc)/1000+"¬AB÷3¬AG÷2¬AH÷1";
function evidence(raw){const bytes=Buffer.from(raw);return {schema:"ai-matchlab.isolated-historical-feed.v1",dayKey:day,provider:"flashscore",observationKind:"retrospective_provider_response",requestedOffset:-1,url:"https://2.flashscore.ninja/2/x/feed/f_1_-1_3_en_1",httpStatus:200,requestStartedAt:"2026-12-02T08:00:00.000Z",observedAt:"2026-12-02T08:00:01.000Z",bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex"),contentBase64:bytes.toString("base64"),authority:{productionWrite:false,publication:false,settlement:false}};}
const input={day,reportBytes,rows,existingFinals:new Map([["existing",Buffer.from("immutable")]]),evidence:evidence(["hold1234","good1234","keep1234","conf1234"].map(wire).join("~"))};

const digest=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
test("native settlement sandbox binds retrospective provenance and rejects rehashed altered truth",()=>{
 const adjusted={...input,rows:rows.map(r=>({...r,matchId:r.canonicalId}))};
 const plan=planRetrospectiveAdmission(adjusted),canonicalRows=buildRetrospectiveNativeProjection({plan,input:adjusted}).rows;
 const row=canonicalRows.find(r=>r.canonicalId==="new"),generatedAt="2026-12-02T09:00:00.000Z";
 const runtimeBefore={fixtures:[]},runtimeAfter={fixtures:[{...row,matchKey:null,state:"staging",source:"canonical-fixtures",sources:{canonicalFixtures:{sourceFile:"canonical-fixtures/"+day+"/test.1.json",syncedAt:generatedAt}},meta:{canonicalFixtureSync:true}}]};
 const args={plan,input:adjusted,canonicalRows,runtimeBefore,runtimeAfter,generatedAt};
 const candidate=buildRetrospectiveSettlement(args);
 assert.equal(candidate.finals.length,1);
 assert.equal(candidate.finals[0].payload.source,"flashscore_retrospective_exact_native_identity");
 assert.equal(candidate.finals[0].payload.sources[0].observedAt,adjusted.evidence.observedAt);
 assert.equal(candidate.manifest.authority.settlement,false);
 assert.equal(verifyRetrospectiveSettlement({...args,candidate,expectedManifestSha256:digest(candidate.manifest)}).finalCount,1);
 const changed=structuredClone(candidate);changed.finals[0].payload.scoreHome=9;changed.manifest.finalsSha256=digest(changed.finals);
 assert.throws(()=>verifyRetrospectiveSettlement({...args,candidate:changed,expectedManifestSha256:digest(changed.manifest)}),/semantic_replay_mismatch/);
 assert.throws(()=>buildRetrospectiveSettlement({...args,generatedAt:"2026-12-01T09:00:00.000Z"}),/invalid_generation_clock/);
});
