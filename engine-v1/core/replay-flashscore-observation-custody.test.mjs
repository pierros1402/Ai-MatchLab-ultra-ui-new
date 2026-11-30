import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {revalidateRetainedFlashscore as q} from './replay-flashscore-observation-custody.mjs';
const bytes=x=>Buffer.from(JSON.stringify(x)),hash=b=>createHash('sha256').update(b).digest('hex');
function fixture(){
 const dayKey='2026-11-29',priorProducerCommit='a'.repeat(40),currentProducerCommit='b'.repeat(40);
 const audit={schema:'ai-matchlab.canonical-replay-reconciliation-audit.v3',dayKey,files:[],publicationAuthorized:false};
 const ab=bytes(audit);
 const report=c=>({schema:'ai-matchlab.independent-flashscore-replay-observations.v1',dayKey,producerCommit:c,reconciliationSha256:hash(ab),feeds:[],rows:[],publicationAuthorized:false,canonicalWriteAuthorized:false,fullCurrentTruthQualified:false});
 return {priorAuditBytes:ab,currentAuditBytes:ab,priorReportBytes:bytes(report(priorProducerCommit)),currentReportBytes:bytes(report(currentProducerCommit)),priorProducerCommit,currentProducerCommit,readSaved:()=>{throw Error('not expected')},readCurrent:()=>{throw Error('not expected')}};
}
test('empty custody cannot grant admission',()=>{const r=q(fixture());assert.equal(r.admissionOverrideAuthorized,false);assert.equal(r.publicationAuthorized,false)});
for(const [name,mutate] of Object.entries({commit:r=>r.producerCommit='c'.repeat(40),audit:r=>r.reconciliationSha256='0'.repeat(64),authority:r=>r.publicationAuthorized=true,duplicate:r=>r.feeds=[{offset:0,url:'https://2.flashscore.ninja/2/x/feed/f_1_0_3_en_1'},{offset:0,url:'https://2.flashscore.ninja/2/x/feed/f_1_0_3_en_1'}],url:r=>r.feeds=[{offset:0,url:'https://example.com/'}],hash:r=>r.feeds=[{offset:0,url:'https://2.flashscore.ninja/2/x/feed/f_1_0_3_en_1',responseBase64:'YQ==',responseSha256:'0'.repeat(64)}]}))test('rejects '+name,()=>{const f=fixture(),r=JSON.parse(f.priorReportBytes);mutate(r);f.priorReportBytes=bytes(r);assert.throws(()=>q(f))});
test('absent historical observation is never a current pass',()=>{const f=fixture(),r=JSON.parse(f.currentReportBytes);r.rows=[{path:'data/canonical-fixtures/2026-11-29/test.1.json',canonicalId:'cid',boundedTruthQualified:false}];f.currentReportBytes=bytes(r);const out=q(f);assert.equal(out.rows[0].decision,'NO_RETAINED_QUALIFICATION');assert.equal(out.rows[0].currentTruthQualified,false)});
