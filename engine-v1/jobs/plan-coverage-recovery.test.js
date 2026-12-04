import test from "node:test";
import assert from "node:assert/strict";
import { planCoverageRecovery } from "./plan-coverage-recovery.js";

const dayKey = "2026-12-03";
const row = (slug, ids, overrides = {}) => ({canonicalSlug:slug, classification:"known_active", publicationEligible:true, acquisitionEligible:true, targetDayFixtureCount:ids.length, targetDaySourceIds:ids, ...overrides});
const discovery = competitions => ({schema:"ai-matchlab.provider-competition-discovery.v1",ok:true,dayKey,provider:"flashscore",competitions});
const plan = (competitions, counts = {}, extra = {}) => planCoverageRecovery({dayKey,expected:new Map(),discovery:discovery(competitions),effectiveSlugs:["alb.1","cyp.1","eng.1"],canonicalCount:slug=>counts[slug]||0,...extra});

test("independent discovery repairs zero and partial coverage without expected-matches",()=>{
  assert.deepEqual(plan([row("alb.1",["a","b"]),row("cyp.1",["c","d","e"]),row("eng.1",["f"])],{"cyp.1":1,"eng.1":1}),[{slug:"alb.1",expected:2},{slug:"cyp.1",expected:3}]);
});
test("duplicate observations and expected evidence do not inflate denominator",()=>{
  assert.deepEqual(plan([row("alb.1",["a","b"]),row("alb.1",["b","c"])],{}, {expected:new Map([["alb.1",2]])}),[{slug:"alb.1",expected:3}]);
});
test("candidate, disabled/out-of-scope, ineligible and malformed discovery rows never expand scope",()=>{
  assert.deepEqual(plan([row("tan.1",["a"]),row("alb.1",["b"],{classification:"candidate"}),row("cyp.1",["c"],{acquisitionEligible:false}),row("eng.1",["d","d"]),row("eng.1",["e"],{targetDayFixtureCount:2})],{}, {expected:new Map([["tan.1",2]])}),[]);
});
test("wrong-day or unsuccessful discovery cannot trigger acquisition",()=>{
  for(const override of [{dayKey:"2026-12-02"},{ok:false},{provider:"other"},{schema:"wrong"}]) {
    assert.deepEqual(plan([],{}, {discovery:{...discovery([row("alb.1",["a"])]),...override}}),[]);
  }
});
test("expected-only recovery remains available and detects partial coverage",()=>{
  assert.deepEqual(plan([],{"alb.1":1},{discovery:null,expected:new Map([["alb.1",3],["eng.1",1]])}),[{slug:"alb.1",expected:3},{slug:"eng.1",expected:1}]);
});
test("count-complete coverage does not claim exact fixture identity proof",()=>{
  assert.deepEqual(plan([row("alb.1",["a","b"])],{"alb.1":2}),[]);
});

test("count parity cannot hide missing exact provider membership",()=>{
  const canonicalRows=()=>[{dayKey,leagueSlug:"alb.1",providerIds:{flashscore:"a"}},{dayKey,leagueSlug:"alb.1",providerIds:{flashscore:"c"}}];
  assert.deepEqual(plan([row("alb.1",["a","b"])],{"alb.1":2},{canonicalRows}),[{slug:"alb.1",expected:2,requiredFlashscoreIds:["a","b"],missingFlashscoreIds:["b"]}]);
});
test("provider namespaces, day, competition, duplicate ownership and conflicting observations are fail-closed",()=>{
  const base={dayKey,leagueSlug:"alb.1"};
  const canonicalRows=()=>[
    {...base,source:"espn",sourceId:"a"},
    {...base,source:"reconciled",sourceId:"b"},
    {...base,providerIds:{flashscore:"c"},sources:{flashscore:{sourceId:"other"}}},
    {...base,providerIds:{flashscore:"d"}},{...base,providerIds:{flashscore:"d"}},
    {...base,dayKey:"2026-12-02",providerIds:{flashscore:"e"}},
    {...base,leagueSlug:"cyp.1",providerIds:{flashscore:"f"}}
  ];
  assert.deepEqual(plan([row("alb.1",["a","b","c","d","e","f"])],{"alb.1":7},{canonicalRows})[0].missingFlashscoreIds,["a","b","c","d","e","f"]);
});
test("exact provider observations satisfy membership without deleting other-provider rows",()=>{
  const base={dayKey,leagueSlug:"alb.1"};
  const canonicalRows=()=>[{...base,source:"reconciled",providerIds:{flashscore:"a"},sources:{flashscore:{sourceId:"a"}}},{...base,source:"flashscore",sourceId:"b",sourceMatchId:"b"},{...base,source:"espn",sourceId:"x"}];
  assert.deepEqual(plan([row("alb.1",["a","b"])],{"alb.1":3},{canonicalRows}),[]);
});

test("whole-day membership rejects duplicate IDs in another league even when target count matches",()=>{
  const base={dayKey,providerIds:{flashscore:"a"}};
  const result=plan([row("alb.1",["a"])],{"alb.1":1},{canonicalDayRows:()=>[
    {...base,leagueSlug:"alb.1"},{...base,leagueSlug:"cyp.1"}
  ]});
  assert.deepEqual(result[0].missingFlashscoreIds,["a"]);
});
test("conflicting observations cannot be hidden behind another valid owner",()=>{
  const base={dayKey,leagueSlug:"alb.1",providerIds:{flashscore:"a"}};
  assert.deepEqual(plan([row("alb.1",["a"])],{"alb.1":2},{canonicalDayRows:()=>[
    base,{...base,leagueSlug:"cyp.1",sources:{flashscore:{sourceId:"b"}}}
  ]})[0].missingFlashscoreIds,["a"]);
});
test("cross-league discovery claims fail before recovery planning",()=>{
  assert.throws(()=>plan([row("alb.1",["a"]),row("cyp.1",["a"])],{}),/coverage_discovery_cross_league_identity_conflict:a/);
});
test("same-day unique ownership passes; different day does not contaminate the membership check",()=>{
  assert.deepEqual(plan([row("alb.1",["a"])],{"alb.1":1},{canonicalDayRows:()=>[
    {dayKey,leagueSlug:"alb.1",providerIds:{flashscore:"a"}},
    {dayKey:"2026-12-02",leagueSlug:"cyp.1",providerIds:{flashscore:"a"}}
  ]}),[]);
});
