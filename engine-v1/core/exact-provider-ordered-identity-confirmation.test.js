import test from "node:test";
import assert from "node:assert/strict";
import {classifyOrderedIdentityConfirmation as classify} from "./exact-provider-ordered-identity-confirmation.js";
const c={canonicalId:"fixture-1",dayKey:"2026-12-01",leagueSlug:"eng.1",kickoffUtc:"2026-12-01T12:00:00Z",homeTeam:"North City",awayTeam:"South United"};
const row={source:"api_football",providerMatchId:"123",providerLeagueId:39,leagueSlug:c.leagueSlug,requestedDayKey:c.dayKey,kickoffUtc:c.kickoffUtc,homeTeam:c.homeTeam,awayTeam:c.awayTeam,homeTeamId:"11",awayTeamId:"22",evidenceUrl:"https://v3.football.api-sports.io/fixtures?id=123",evidencePurpose:"fixture_identity_confirmation_only",oddsRequested:false};
const result={source:"api_football",endpointKind:"fixtures",oddsRequested:false,leagueSlug:c.leagueSlug,dayKey:c.dayKey,providerLeagueId:39,ok:true,rows:[row]};
test("ordered and reversed independent evidence are distinct and never authorize mutation",()=>{
 const a=classify(c,result),b=classify(c,{...result,rows:[{...row,homeTeam:row.awayTeam,awayTeam:row.homeTeam,homeTeamId:row.awayTeamId,awayTeamId:row.homeTeamId}]});
 assert.equal(a.status,"INDEPENDENT_SUPPORTS_CANONICAL_ORDER");
 assert.equal(b.status,"INDEPENDENT_SUPPORTS_REVERSED_ORDER");
 assert.match(a.evidenceSha256,/^[a-f0-9]{64}$/);assert.notEqual(a.evidenceSha256,b.evidenceSha256);
 for(const x of [a,b])assert.deepEqual(x.authority,{canonicalIdentityMutation:false,kickoffMutation:false,fixtureSuppression:false,publication:false});
});
test("ambiguity, unrelated teams, missing evidence and provider failure never imply confirmation",()=>{
 assert.equal(classify(c,{...result,rows:[row,row]}).status,"AMBIGUOUS_INDEPENDENT_KICKOFF_BUCKET");
 assert.equal(classify(c,{...result,rows:[]}).status,"NO_INDEPENDENT_FIXTURE_AT_KICKOFF");
 assert.equal(classify(c,{...result,rows:[{...row,homeTeam:"Other City"}]}).status,"INDEPENDENT_ORDER_NOT_PROVEN");
 assert.equal(classify(c,{...result,ok:false,status:"RATE_LIMITED"}).status,"INDEPENDENT_SOURCE_UNAVAILABLE");
});
test("reject wrong provenance, wrong day, odds and incomplete native identities",()=>{
 for(const bad of [{source:"flashscore"},{oddsRequested:true},{endpointKind:"odds"},{dayKey:"2026-12-02"}])assert.equal(classify(c,{...result,...bad}).status,"INDEPENDENT_SOURCE_CONTRACT_INVALID");
 for(const bad of [{homeTeamId:null},{awayTeamId:"11"},{providerLeagueId:40},{evidenceUrl:"https://example.invalid"},{requestedDayKey:"2026-12-02"},{oddsRequested:true}])assert.equal(classify(c,{...result,rows:[{...row,...bad}]}).status,"INDEPENDENT_FIXTURE_EVIDENCE_INVALID");
 assert.equal(classify({...c,dayKey:"2026-12-02"},result).status,"INVALID_CANDIDATE");
});
