import test from 'node:test';
import assert from 'node:assert/strict';
import {preserveAcquiredCanonicalIdentity} from './run-fixture-acquisition-chunk.js';

const dayKey='2026-12-12';
const leagueSlug='ven.1';
const kickoffUtc=dayKey+'T21:30Z';
const old={canonicalId:'cid_ven1_carabobo_deportivotachira_20261212',canonicalAliases:['cid_ven1_carabobo_deptachira_20261212'],dayKey,leagueSlug,kickoffUtc,homeTeam:'Carabobo',awayTeam:'Deportivo Táchira',source:'espn',providerIds:{espn:'401937634',flashscore:'0dJGd4O9'},providerTeamIds:{flashscore:{home:'6cmntinM',away:'t8oez9vd'}}};
const fresh={canonicalId:old.canonicalAliases[0],source:'flashscore',sourceId:'0dJGd4O9',dayKey,leagueSlug,kickoffUtc,homeTeam:'Carabobo',awayTeam:'Dep. Tachira',providerTeamIds:old.providerTeamIds,status:'PRE',scoreHome:null,scoreAway:null};
test('exact native occurrence retains established canonical identity without importing score or status',()=>{
 const prior={...old,status:'FT',scoreHome:9,scoreAway:9};
 const actual=preserveAcquiredCanonicalIdentity(fresh,'flashscore',[prior]);
 assert.equal(actual.canonicalId,old.canonicalId);
 assert.equal(actual.awayTeam,old.awayTeam);
 assert.equal(actual.status,'PRE');assert.equal(actual.scoreHome,null);
 assert.deepEqual(actual.canonicalAliases,old.canonicalAliases);
 assert.equal(fresh.canonicalId,old.canonicalAliases[0]);
 assert.deepEqual(preserveAcquiredCanonicalIdentity(actual,'flashscore',[prior]),actual);
});
test('unproven alias, switched clubs, different occurrence, different native ID and absent evidence do not bind',()=>{
 for(const r of [{...fresh,canonicalId:'cid_unknown'},{...fresh,kickoffUtc:dayKey+'T22:30Z'},{...fresh,leagueSlug:'ven.2'},{...fresh,sourceId:'another1'},{...fresh,providerTeamIds:{flashscore:{home:'t8oez9vd',away:'6cmntinM'}}}]){
  assert.strictEqual(preserveAcquiredCanonicalIdentity(r,'flashscore',[old]),r);
 }
 assert.strictEqual(preserveAcquiredCanonicalIdentity(fresh,'flashscore',[]),fresh);
});
test('duplicate native claims fail closed irrespective of order',()=>{
 const other={...old,canonicalId:'cid_conflict'};
 for(const rows of [[old,other],[other,old]])assert.throws(()=>preserveAcquiredCanonicalIdentity(fresh,'flashscore',rows),/ACQUISITION_NATIVE_IDENTITY_AMBIGUOUS/);
});
