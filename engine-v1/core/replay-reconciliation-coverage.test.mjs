import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buildReplayCoverage} from './replay-reconciliation-coverage.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex'),bytes=o=>Buffer.from(JSON.stringify(o));
function fixture(){
 const path='data/canonical-fixtures/2026-11-29/test.1.json',saved=bytes({x:1}),current=bytes({x:2});
 const row={path,canonicalId:'cid_test',savedSha256:hash(saved),currentSha256:hash(current),boundedTruthQualified:true,decision:'EXACT_TERMINAL_BUNDLE',publicationAuthorized:false};
 const audit={schema:'ai-matchlab.canonical-replay-reconciliation-audit.v3',dayKey:'2026-11-29',publicationAuthorized:false,files:[{path,qualified:false,savedSha256:row.savedSha256,currentSha256:row.currentSha256,sourceBindings:[{canonicalId:row.canonicalId,provider:'espn',exactArchivedBinding:true}],fieldDiff:{fixtures:[{path:[row.canonicalId,'status']}],envelope:[{path:['sourceMeta']}],fixtureOrderChanged:false}}]};
 const producerCommit='a'.repeat(40),common={dayKey:audit.dayKey,producerCommit,fullCurrentTruthQualified:false,canonicalWriteAuthorized:false,publicationAuthorized:false};
 return {audit,espn:{...common,schema:'ai-matchlab.espn-replay-bounded-truth-qualification.v1',rows:[row]},fs:{...common,schema:'ai-matchlab.independent-flashscore-replay-observations.v1',rows:[]},producerCommit,saved,current};
}
function run(f){const auditBytes=bytes(f.audit);return buildReplayCoverage({auditBytes,espnBytes:bytes({reconciliationSha256:hash(auditBytes),...f.espn}),flashscoreBytes:bytes({reconciliationSha256:hash(auditBytes),...f.fs}),producerCommit:f.producerCommit,readSaved:()=>f.saved,readCurrent:()=>f.current});}
test('all row evidence accounted without admitting file or envelope',()=>{const r=run(fixture());assert.equal(r.summary.boundedQualifiedRows,1);assert.equal(r.summary.blockedFilesWithAllRowsBoundedQualified,1);assert.equal(r.files[0].fileAdmissionAuthorized,false);assert.equal(r.fullCurrentTruthQualified,false);assert.equal(r.files[0].envelopeChanges.length,1);});
test('unobserved row remains hold',()=>{const f=fixture();f.espn.rows=[];assert.equal(run(f).summary.holdRows,1)});
for(const [name,mutate] of Object.entries({digest:f=>f.espn.reconciliationSha256='0'.repeat(64),commit:f=>f.fs.producerCommit='b'.repeat(40),authority:f=>f.espn.publicationAuthorized=true,duplicate:f=>f.espn.rows.push({...f.espn.rows[0]}),orphan:f=>f.espn.rows[0].canonicalId='other',rowHash:f=>f.espn.rows[0].currentSha256='0'.repeat(64),bytes:f=>f.current=bytes({x:3}),provider:f=>f.audit.files[0].sourceBindings[0].provider='flashscore',unbound:f=>f.audit.files[0].sourceBindings[0].exactArchivedBinding=false,decision:f=>f.espn.rows[0].decision='HOLD',missingDiff:f=>f.audit.files[0].fieldDiff.fixtures=[],path:f=>f.audit.files[0].path='../other.json'}))test('rejects '+name,()=>{const f=fixture();mutate(f);assert.throws(()=>run(f))});
