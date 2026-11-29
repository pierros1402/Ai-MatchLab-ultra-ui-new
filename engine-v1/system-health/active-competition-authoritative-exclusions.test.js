import test from "node:test";
import assert from "node:assert/strict";
import { buildActiveCompetitionCompleteness } from "./active-competition-completeness-policy.js";
function input(){
 const day="2026-11-28",slug="rsa.1";
 return {dayKey:day,effectiveSlugs:[slug],canonicalCounts:{[slug]:2},
  discovery:{ok:true,dayKey:day,hash:"bound-hash",competitions:[{canonicalSlug:slug,classification:"known_active",
   publicationEligible:true,targetDayFixtureCount:3,targetDaySourceIds:["FS1","FS2","FS3"]}],
   fixtures:[{provider:"flashscore",providerFixtureId:"FS3",dayKey:day,canonicalSlug:slug,eligibility:"eligible"}]},
  providerFixtureCoverage:{schema:"ai-matchlab.provider-fixture-coverage.v1",dayKey:day,discoveryHash:"bound-hash",
   exclusions:[{reasonCode:"provider_fixture_authoritative_wrong_day",provider:"flashscore",providerFixtureId:"FS3",
    dayKey:day,leagueSlug:slug,canonicalId:"removed",sourceCommit:"a".repeat(40),sourceBlobSha:"b".repeat(40)}]}};
}
test("authoritative exclusion adjusts only effective count and preserves raw discovery",()=>{
 const report=buildActiveCompetitionCompleteness(input()),row=report.bySlug["rsa.1"];
 assert.equal(report.ok,true);assert.equal(row.rawProviderFixtureCount,3);assert.equal(row.providerFixtureCount,2);
 assert.equal(row.authoritativeExclusions[0].providerFixtureId,"FS3");
});
test("stale, unrelated, duplicate and unproven exclusions cannot erase a true shortfall",()=>{
 for(const mutate of [v=>v.providerFixtureCoverage=null,v=>v.providerFixtureCoverage.discoveryHash="stale",
  v=>v.providerFixtureCoverage.exclusions[0].reasonCode="arbitrary",
  v=>v.providerFixtureCoverage.exclusions[0].providerFixtureId="OTHER",
  v=>v.providerFixtureCoverage.exclusions[0].sourceBlobSha=null,
  v=>v.discovery.fixtures.push({...v.discovery.fixtures[0]})]){
  const value=input();mutate(value);assert.equal(buildActiveCompetitionCompleteness(value).ok,false);
 }
 const v=input();v.providerFixtureCoverage.exclusions.push({...v.providerFixtureCoverage.exclusions[0]});
 assert.equal(buildActiveCompetitionCompleteness(v).bySlug["rsa.1"].providerFixtureCount,2);
});
