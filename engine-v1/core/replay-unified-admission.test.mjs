import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buildReplayCoverage} from './replay-reconciliation-coverage.mjs';
import {unifyReplayAdmission} from './replay-unified-admission.mjs';
const bytes=x=>Buffer.from(JSON.stringify(x)),hash=b=>createHash('sha256').update(b).digest('hex');
function fixture(){
 const dayKey='2026-11-29',producerCommit='a'.repeat(40),sourceTruthCommit='b'.repeat(40),path='data/canonical-fixtures/'+dayKey+'/test.1.json',raw=bytes({fixtures:[]});
 const auditBytes=bytes({schema:'ai-matchlab.canonical-replay-reconciliation-audit.v3',dayKey,changedFiles:0,files:[],publicationAuthorized:false});
 const common={dayKey,producerCommit,reconciliationSha256:hash(auditBytes),publicationAuthorized:false,canonicalWriteAuthorized:false,fullCurrentTruthQualified:false,rows:[]};
 const espnBytes=bytes({...common,schema:'ai-matchlab.espn-replay-bounded-truth-qualification.v1'}),flashscoreBytes=bytes({...common,schema:'ai-matchlab.independent-flashscore-replay-observations.v1'});
 const input={auditBytes,espnBytes,flashscoreBytes,producerCommit,sourceTruthCommit,inventory:[path],readSaved:()=>raw,readCurrent:()=>raw};
 input.coverageBytes=bytes(buildReplayCoverage(input));
 input.lineageBytes=bytes({schema:'ai-matchlab.replay-flashscore-persisted-lineage.v1',producerCommit,sourceTruthCommit,coverageSha256:hash(input.coverageBytes),publicationAuthorized:false,fullCurrentTruthQualified:false,reports:[]});
 return input;
}
test('identical full inventory permits only runner replay',()=>{const r=unifyReplayAdmission(fixture());assert.equal(r.runnerReplayAuthorized,true);assert.equal(r.publicationAuthorized,false);assert.equal(r.canonicalWriteAuthorized,false)});
for(const [name,mutate] of Object.entries({empty:f=>f.inventory=[],duplicate:f=>f.inventory.push(f.inventory[0]),unsafe:f=>f.inventory[0]='../x.json',drift:f=>f.readCurrent=()=>bytes({fixtures:[1]}),coverage:f=>{const x=JSON.parse(f.coverageBytes);x.summary.held=99;f.coverageBytes=bytes(x)},wrongCommit:f=>f.producerCommit='c'.repeat(40),lineage:f=>{const x=JSON.parse(f.lineageBytes);x.coverageSha256='0'.repeat(64);f.lineageBytes=bytes(x)},orphan:f=>{const x=JSON.parse(f.lineageBytes);x.reports=[{path:'other',publicationAuthorized:false}];f.lineageBytes=bytes(x)}}))test('rejects '+name,()=>{const f=fixture();mutate(f);assert.throws(()=>unifyReplayAdmission(f))});
