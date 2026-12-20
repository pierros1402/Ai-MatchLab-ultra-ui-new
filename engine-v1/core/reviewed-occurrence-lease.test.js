import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {parseOccurrenceSource} from './reviewed-occurrence-admission.js';
const hash=b=>createHash('sha256').update(b).digest('hex');
const bytes=v=>Buffer.from(JSON.stringify(v));
const league='fra.coupe_de_france',days=['2026-12-18','2026-12-19'];
const nowMs=Date.parse('2026-12-18T10:00:00Z');

function fixture(pin){
  const common={leagueSlug:league,providerIds:{espn:'123'},providerTeamIds:{espn:{home:'11',away:'22'}},homeTeam:'h',awayTeam:'a',status:'PRE'};
  const rows=[{...common,canonicalId:'cid_retained',dayKey:days[0],kickoffUtc:'2026-12-18T17:00:00Z'},{...common,canonicalId:'cid_stale',dayKey:days[1],kickoffUtc:'2026-12-19T14:30:00Z'}];
  const event={id:'123',date:rows[0].kickoffUtc,status:{type:{state:'pre',completed:false}},competitions:[{competitors:[{homeAway:'home',team:{id:'11'}},{homeAway:'away',team:{id:'22'}}]}]};
  const rawSources=new Map(days.map((day,i)=>[day,bytes({leagues:[{slug:league}],events:i?[]:[event]})]));
  const sourceRequests=days.map((day,i)=>({day,url:'https://site.api.espn.com/apis/site/v2/sports/soccer/'+league+'/scoreboard?dates='+day.replaceAll('-','')+'&limit=1000',ok:true,httpStatus:200,observedAt:new Date(nowMs-1000).toISOString(),events:i?0:1,sha256:hash(rawSources.get(day))}));
  const verifiedAt=new Date(nowMs).toISOString();
  const entry={rows,observations:parseOccurrenceSource(rawSources.get(days[0]),league),sourceReceipts:sourceRequests,verifiedAt,retainedId:'cid_retained',staleId:'cid_stale'};
  const evidence={schema:'ai-matchlab.occurrence-renewal-evidence-v1',...pin,verifiedAt,productionWrite:false,publicationAuthorized:false,activationManifestCommitted:false,sourceRequests,entries:[entry]};
  const f={rawSources,priorEntries:structuredClone([entry]),currentRows:structuredClone(rows),referencePaths:{cid_stale:['data/canonical-fixtures/'+days[1]+'/'+league+'.json','data/value-data-acquisition/queue.json']},pin:{...pin},nowMs,evidence};
  return seal(f);
}
function seal(f){f.evidenceBytes=bytes(f.evidence);f.manifestBytes=bytes({schema:'ai-matchlab.reviewed-espn-occurrence-v1',entries:f.evidence.entries.map(e=>({...e,evidenceId:'sha256:'+hash(f.evidenceBytes)}))});return f;}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {buildPrivateOccurrenceLease as build,verifyPrivateOccurrenceLease as verify,preparePrivateOccurrenceLeaseCommit as prepare,advancePrivateOccurrenceLeaseRef as advance,rollbackPrivateOccurrenceLeaseRef as rollback,LEASE_PATH} from './reviewed-occurrence-lease.js';
const ref='refs/ai-matchlab/occurrence-admission/test';
function setup(t){
  const repo=fs.mkdtempSync(path.join(os.tmpdir(),'matchlab-lease-test-'));t.after(()=>fs.rmSync(repo,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',['-C',repo,...args],{stdio:['ignore','pipe','pipe']}).toString().trim();
  git('init','-q');git('config','user.name','Test');git('config','user.email','test@invalid');
  fs.mkdirSync(path.join(repo,'data'));fs.writeFileSync(path.join(repo,'data','original.json'),'{}\n');
  git('add','.');git('commit','-qm','base');
  const pin={candidateSha:'a'.repeat(40),inputSha:git('rev-parse','HEAD'),inputDataTree:git('rev-parse','HEAD:data')};
  git('update-ref',ref,pin.inputSha,'0'.repeat(40));
  const context=fixture(pin),built=build(context);assert.equal(built.status,'PRIVATE_LEASE_BUILT');
  return {repo,git,pin,context,built};
}
test('pack, independently reverify, prepare, CAS, rollback without touching HEAD or worktree',t=>{
  const {repo,git,pin,context,built}=setup(t);
  assert.equal(verify(built.bytes,context).status,'PRIVATE_ADMISSION_CANDIDATE_VERIFIED');
  const p=prepare({repo,context,bytes:built.bytes});
  assert.equal(p.status,'PRIVATE_LEASE_COMMIT_PREPARED');assert.equal(git('rev-parse',ref),pin.inputSha);
  assert.equal(git('diff','--name-only',pin.inputSha,p.commit),LEASE_PATH);
  const a=advance({repo,ref,commit:p.commit,context});assert.equal(a.status,'PRIVATE_LEASE_REF_ADVANCED');
  assert.equal(git('rev-parse',ref),p.commit);assert.equal(git('rev-parse','HEAD'),pin.inputSha);
  assert.equal(advance({repo,ref,commit:p.commit,context}).reason,'REF_LEASE_CONFLICT');
  assert.equal(rollback({repo,ref,commit:p.commit,pin}).status,'PRIVATE_LEASE_REF_ROLLED_BACK');
  assert.equal(git('rev-parse',ref),pin.inputSha);assert.equal(git('status','--porcelain'),'');
});
test('expired lease cannot advance, even after successful prepare',t=>{
  const {repo,git,pin,context,built}=setup(t),p=prepare({repo,context,bytes:built.bytes});
  const expired={...context,nowMs:context.nowMs+299000};
  assert.equal(advance({repo,ref,commit:p.commit,context:expired}).reason,'ADMISSION_EXPIRED');assert.equal(git('rev-parse',ref),pin.inputSha);
});
test('a different ref owner prevents rollback',t=>{
  const {repo,git,pin,context,built}=setup(t),p=prepare({repo,context,bytes:built.bytes});
  assert.equal(advance({repo,ref,commit:p.commit,context}).status,'PRIVATE_LEASE_REF_ADVANCED');
  git('update-ref',ref,pin.inputSha,p.commit);
  assert.equal(rollback({repo,ref,commit:p.commit,pin}).reason,'ROLLBACK_REF_CONFLICT');
  assert.equal(git('rev-parse',ref),pin.inputSha);
});
test('cannot advance any production branch or HEAD',t=>{
  const {repo,context,built}=setup(t),p=prepare({repo,context,bytes:built.bytes});
  assert.equal(advance({repo,ref:'refs/heads/main',commit:p.commit,context}).reason,'PRIVATE_REF_REQUIRED');
});
test('rejects altered envelope even if raw evidence still valid',t=>{
  const {context,built}=setup(t),envelope=JSON.parse(built.bytes);
  envelope.admission.expiresAtMs++;
  assert.equal(verify(bytes(envelope),context).reason,'LEASE_ADMISSION_DRIFT');
});
test('rejects raw digest change within envelope',t=>{
  const {context,built}=setup(t),e=JSON.parse(built.bytes);e.rawSources[0].bytes=Buffer.from('{}').toString('base64');
  assert.equal(verify(bytes(e),context).reason,'RAW_DIGEST');
});
test('preparation refuses wrong current data tree and creates no ref change',t=>{
  const {repo,git,pin,context,built}=setup(t);
  assert.equal(prepare({repo,context:{...context,pin:{...pin,inputDataTree:'f'.repeat(40)}},bytes:built.bytes}).reason,'BASE_DATA_TREE_DRIFT');
  assert.equal(git('rev-parse',ref),pin.inputSha);
});
test('rejects existing lease path rather than silently overwrite',t=>{
  const {repo,git,context,built}=setup(t);
  fs.writeFileSync(path.join(repo,LEASE_PATH),'existing');git('add','.');git('commit','-qm','existing lease');
  const pin={...context.pin,inputSha:git('rev-parse','HEAD'),inputDataTree:git('rev-parse','HEAD:data')};
  assert.equal(prepare({repo,context:{...context,pin},bytes:built.bytes}).reason,'EXISTING_LEASE_REQUIRES_SEPARATE_RENEWAL');
});
