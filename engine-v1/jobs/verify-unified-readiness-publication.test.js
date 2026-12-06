import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {verifyReadinessPublication} from './verify-unified-readiness-publication.js';
const day='2026-12-06',hash='a'.repeat(64);
function fixture(){
 const summary={fixtures:2,applicable:2,ready:1,insufficient:1,byReason:{missing_model_assessment:1}};
 const readiness={schema:'ai-matchlab.value-data-readiness.v1',date:day,fixtureUniverse:{hash},complete:false,summary,rows:[
 {canonicalId:'a',status:'READY',reasons:[]},{canonicalId:'b',status:'INSUFFICIENT_DATA',reasons:['missing_model_assessment']}]};
 const json=JSON.stringify(readiness);
 const plan={date:day,count:1,dataReadiness:{complete:false,...summary}};
 return structuredClone({coverage:{ok:true,dayKey:day,source:{fixtureUniverse:{hash}}},readiness,plan,comparison:{date:day,dataReadiness:readiness,unifiedPlan:plan,readinessEvidence:{date:day,fixtureUniverseHash:hash,json,sha256:createHash('sha256').update(json).digest('hex')}}});
}
test('consistent partial readiness remains partial, never certifies production',()=>{
 assert.deepEqual(verifyReadinessPublication(day,fixture()),{ok:true,date:day,ready:1,applicable:2,complete:false,publicationApproved:false});
});
for(const [name,mutate] of [
 ['missing coverage',x=>delete x.coverage],
 ['wrong universe',x=>x.coverage.source.fixtureUniverse.hash='b'.repeat(64)],
 ['missing readiness',x=>delete x.readiness],
 ['duplicate row',x=>x.readiness.rows[1].canonicalId='a'],
 ['false readiness count',x=>x.readiness.summary.ready=2],
 ['false completeness',x=>x.readiness.complete=true],
 ['wrong date',x=>x.comparison.date='2026-12-05'],
 ['damaged envelope',x=>x.comparison.readinessEvidence.sha256='b'.repeat(64)],
 ['different comparison rows',x=>{x.comparison.dataReadiness=structuredClone(x.readiness);x.comparison.dataReadiness.rows[0].canonicalId='c';}],
 ['different unified summary',x=>{x.plan=structuredClone(x.plan);x.plan.dataReadiness.ready=0;}],
 ['different pick count',x=>{x.plan=structuredClone(x.plan);x.plan.count=0;}]
])test('rejects '+name,()=>{const x=fixture();mutate(x);assert.throws(()=>verifyReadinessPublication(day,x));});
