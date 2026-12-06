import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {resolveDataPath} from '../storage/data-root.js';

export function verifyReadinessPublication(day,{coverage,readiness,comparison,plan}){
  assert.match(day,/^\d{4}-\d{2}-\d{2}$/);
  assert.equal(coverage?.ok,true,'coverage report missing or invalid');
  assert.equal(coverage.dayKey,day);
  assert.equal(readiness?.schema,'ai-matchlab.value-data-readiness.v1');
  assert.equal(readiness.date,day);
  assert.match(readiness.fixtureUniverse?.hash||'',/^[a-f0-9]{64}$/);
  assert.equal(coverage.source?.fixtureUniverse?.hash,readiness.fixtureUniverse.hash);
  assert.ok(Array.isArray(readiness.rows));
  const rows=readiness.rows;
  assert.equal(new Set(rows.map(r=>r.canonicalId)).size,rows.length);
  assert.ok(rows.every(r=>typeof r.canonicalId==='string'&&r.canonicalId.length>0&&['READY','INSUFFICIENT_DATA','NOT_APPLICABLE'].includes(r.status)&&Array.isArray(r.reasons)));
  const applicable=rows.filter(r=>r.status!=='NOT_APPLICABLE');
  const ready=applicable.filter(r=>r.status==='READY').length;
  const summary=readiness.summary;
  assert.equal(summary.fixtures,rows.length);
  assert.equal(summary.applicable,applicable.length);
  assert.equal(summary.ready,ready);
  assert.equal(summary.insufficient,applicable.length-ready);
  assert.equal(readiness.complete,applicable.length>0&&ready===applicable.length);
  assert.equal(comparison.date,day);
  const embedded=comparison.dataReadiness;
  assert.ok(embedded);
  assert.equal(embedded.fixtureUniverse?.hash,readiness.fixtureUniverse.hash);
  assert.deepEqual(embedded.rows,rows);
  assert.deepEqual(embedded.summary,summary);
  const envelope=comparison.readinessEvidence;
  assert.equal(envelope?.date,day);
  assert.equal(envelope.fixtureUniverseHash,readiness.fixtureUniverse.hash);
  assert.equal(createHash('sha256').update(envelope.json).digest('hex'),envelope.sha256);
  assert.deepEqual(JSON.parse(envelope.json),embedded);
  assert.equal(plan.date,day);
  assert.equal(comparison.unifiedPlan?.count,plan.count);
  for(const key of ['fixtures','applicable','ready','insufficient','byReason']){
    assert.deepEqual(comparison.unifiedPlan.dataReadiness?.[key],summary[key]);
    assert.deepEqual(plan.dataReadiness?.[key],summary[key]);
  }
  assert.equal(plan.dataReadiness.complete,readiness.complete);
  assert.equal(comparison.unifiedPlan.dataReadiness.complete,readiness.complete);
  return {ok:true,date:day,ready,applicable:applicable.length,complete:readiness.complete,publicationApproved:false};
}
export function verifyUnifiedReadinessPublication(day){
  const read=(...parts)=>JSON.parse(fs.readFileSync(resolveDataPath(...parts),'utf8'));
  return verifyReadinessPublication(day,{coverage:read('value','_coverage-reports',day+'.json'),readiness:read('value-data-readiness',day+'.json'),comparison:read('value-comparison',day+'.json'),plan:read('value-unified',day,'public-plan.json')});
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  console.log(JSON.stringify(verifyUnifiedReadinessPublication(process.argv[2])));
}
