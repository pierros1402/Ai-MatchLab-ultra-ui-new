import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {assessStage20BaseTransport} from './assess-stage20-base-transport.mjs';
function inventory(paths){
 const files=paths.sort().map((path,i)=>({path,bytes:i+1,sha256:'a'.repeat(64)}));
 const body={schema:'ai-matchlab.daily-stage20-complete-tree-inventory.v1',dayKey:'2026-12-05',sourceCommit:'b'.repeat(40),root:'data/',fileCount:files.length,totalBytes:files.reduce((s,r)=>s+r.bytes,0),files,includesIgnored:true,includesUntracked:true,includesTracked:true,stageCaptureAuthorized:false,resumeAuthorized:false,publicationAuthorized:false};
 return {...body,manifestSha256:crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex')};
}
test('base assessment counts allowed and denied bytes without exposing paths or granting transport',()=>{
 const i=inventory(['data/value/a.json','data/value/token.json','data/reference/a.json']);
 const r=assessStage20BaseTransport(i,i.dayKey);
 assert.equal(r.approvedCount,1);assert.equal(r.rejectedCount,2);
 assert.equal(r.approvedBytes,2);assert.equal(r.rejectedBytes,4);
 assert.equal(r.existingPathPolicySatisfied,false);
 for(const k of ['completeBaseTransportAuthorized','resumeAuthorized','publicationAuthorized'])assert.equal(r[k],false);
 assert.ok(!JSON.stringify(r).includes('data/'));
});
test('partitioning preserves assessment beyond 10000 entries',()=>{
 const i=inventory(Array.from({length:10001},(_,n)=>'data/value/'+String(n).padStart(6,'0')+'.json'));
 const r=assessStage20BaseTransport(i,i.dayKey);
 assert.equal(r.approvedCount,10001);assert.equal(r.approvedBytes,i.totalBytes);
 assert.equal(r.rejectedCount,0);assert.equal(r.existingPathPolicySatisfied,true);
 assert.equal(r.completeBaseTransportAuthorized,false);
});
test('invalid day and tampered inventory fail closed',()=>{
 const i=inventory(['data/value/a.json']);
 assert.throws(()=>assessStage20BaseTransport(i,'2026-12-06'),/base_inventory_binding_invalid/);
 assert.throws(()=>assessStage20BaseTransport({...i,totalBytes:99},i.dayKey),/base_inventory_binding_invalid/);
});

test('Daily assessment upload is aggregate-only and default OFF',async()=>{
 const fs=await import('node:fs');
 const workflow=fs.readFileSync(new URL('../../.github/workflows/daily-deploy-snapshot.yml',import.meta.url),'utf8');
 const start=workflow.indexOf('      - name: Assess complete Stage20 base transport (default OFF)');
 const end=workflow.indexOf('      - name: Run daily cycle',start);
 assert.ok(start>=0&&end>start);
 const block=workflow.slice(start,end);
 const split=block.indexOf('      - name: Preserve sanitized Stage20 base assessment');
 assert.ok(split>0);
 const assess=block.slice(0,split),upload=block.slice(split);
 for(const c of ["vars.AIML_DAILY_STAGE20_PARTITIONED_CAPTURE_ENABLED == '1'","steps.shadow_stage20_pre.outcome == 'success'","continue-on-error: true"])assert.ok(assess.includes(c));
 assert.ok(upload.includes("steps.stage20_base_assessment.outcome == 'success'"));
 assert.deepEqual(upload.split('\n').filter(l=>/^\s*path:/.test(l)).map(l=>l.trim()),['path: ${{ runner.temp }}/aiml-stage20-base-assessment.json']);
 assert.doesNotMatch(upload,/aiml-stage20-(?:pre|post)\.json|git push|resumeFrom/);
});
