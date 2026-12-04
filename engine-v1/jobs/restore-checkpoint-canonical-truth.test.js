import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {planCanonicalRestoration,readCheckpointCanonicalDayState,assertCheckpointRestorationAdmission} from './restore-checkpoint-canonical-truth.js';
const final={schema:'ai-matchlab.verified-final-result.v1',verifiedFinalTruth:true,finalTruthVerdict:'verified_final_result',matchId:'cid_eng1_home_away_20260705',leagueSlug:'eng.1',dayKey:'2026-07-05',kickoffUtc:'2026-07-05T12:00:00.000Z',homeTeam:'Home',awayTeam:'Away',scoreHome:1,scoreAway:2,finalScore:{home:1,away:2},sources:[{provider:'flashscore',providerMatchId:'abcdefgh',home:'Home',away:'Away',scoreHome:1,scoreAway:2,kickoffUtc:'2026-07-05T12:00:00.000Z'}]};
const archive={id:'abcdefgh',leagueSlug:'eng.1',kickoff:final.kickoffUtc,homeTeam:'Home',awayTeam:'Away',scoreHome:1,scoreAway:2,status:'FT'};
const input=()=>({dayKey:'2026-07-05',final:structuredClone(final),archiveRows:[structuredClone(archive)],existingRows:[],finalSha256:'a'.repeat(64),archiveSha256:'b'.repeat(64)});
test('restores only an exact existing verified native fact and retains its source hashes',()=>{const p=planCanonicalRestoration(input());assert.equal(p.ok,true);assert.equal(p.canonical.canonicalId,final.matchId);assert.equal(p.canonical.restorationEvidence.finalSha256,'a'.repeat(64));});
test('rejects archive score, ordered teams, kickoff, status, or native ID disagreement',()=>{for(const patch of [{scoreHome:3},{homeTeam:'Away',awayTeam:'Home'},{kickoff:'2026-07-05T13:00Z'},{status:'PEN'},{id:'ijklmnop'}]){const i=input();Object.assign(i.archiveRows[0],patch);assert.equal(planCanonicalRestoration(i).ok,false,JSON.stringify(patch));}});
test('rejects duplicate native archive observations and multiple final provider bindings',()=>{let i=input();i.archiveRows.push(structuredClone(archive));assert.equal(planCanonicalRestoration(i).ok,false);i=input();i.final.sources.push({...i.final.sources[0],providerMatchId:'ijklmnop'});assert.equal(planCanonicalRestoration(i).ok,false);});
test('rejects existing canonical ID, native ID, same event and flipped event',()=>{for(const old of [{canonicalId:final.matchId},{providerIds:{flashscore:'abcdefgh'}},{leagueSlug:'eng.1',kickoffUtc:final.kickoffUtc,homeTeam:'Home',awayTeam:'Away'},{leagueSlug:'eng.1',kickoffUtc:final.kickoffUtc,homeTeam:'Away',awayTeam:'Home'}]){const i=input();i.existingRows.push(old);assert.equal(planCanonicalRestoration(i).ok,false);}});
test('rejects unapproved competition, unverified final, mismatched day and missing proof hashes',()=>{for(const change of [i=>i.approved=false,i=>i.final.verifiedFinalTruth=false,i=>i.dayKey='2026-07-06',i=>i.archiveSha256='']){const i=input();change(i);assert.equal(planCanonicalRestoration(i).ok,false);}});
test('rejects explicit archive competition contradictions',()=>{const i=input();i.archiveRows[0].providerLeaguePath='/football/spain/laliga/';assert.equal(planCanonicalRestoration(i).reason,'EXPLICIT_COMPETITION_CONTRADICTION');});

function admissionFixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'checkpoint-restoration-admission-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const day='2026-07-05',dir=path.join(root,'data/canonical-fixtures',day),journal=path.join(root,'data/recovery-binding-journal');
 fs.mkdirSync(dir,{recursive:true});fs.mkdirSync(journal,{recursive:true});fs.writeFileSync(path.join(dir,'eng.1.json'),'{"fixtures":[]}');
 return {root,day,dir,journal,state:new Map([[day,readCheckpointCanonicalDayState(root,day)]])};
}
test('checkpoint restoration admission accepts unchanged complete day inventory',t=>{const f=admissionFixture(t);assert.doesNotThrow(()=>assertCheckpointRestorationAdmission(f.root,f.state));});
for(const change of ['added','removed','modified'])test('checkpoint restoration admission rejects '+change+' canonical file',t=>{
 const f=admissionFixture(t);
 if(change==='added')fs.writeFileSync(path.join(f.dir,'eng.2.json'),'{}');
 else if(change==='removed')fs.unlinkSync(path.join(f.dir,'eng.1.json'));
 else fs.writeFileSync(path.join(f.dir,'eng.1.json'),'{"fixtures":[{}]}');
 assert.throws(()=>assertCheckpointRestorationAdmission(f.root,f.state),/CANONICAL_DAY_INPUT_DRIFT/);
});
test('checkpoint restoration admission rejects pending binding journal even before snapshot',t=>{
 const f=admissionFixture(t);fs.writeFileSync(path.join(f.journal,f.day+'.json'),'{}');
 assert.throws(()=>assertCheckpointRestorationAdmission(f.root,new Map([[f.day,null]])),/PENDING_BINDING_JOURNAL/);
});
