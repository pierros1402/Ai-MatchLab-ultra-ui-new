import test from 'node:test';
import assert from 'node:assert/strict';
import {signature} from '../engine-v1/value/unified-shadow.js';
import {verifyProspectivePublicationOutputs} from './verify-prospective-publication-outputs.mjs';

const day='2026-12-05';
function fixture(){
 const plan={policyId:'unified-public-u1-incremental-v1',date:day,status:'AVAILABLE',picks:[],count:0,records:[{signature:'a'.repeat(64)}],summary:{picks:0}};
 const signed=body=>({...body,projectionSignature:signature(body)});
 const files={
  [`data/value-unified/${day}/public-plan.json`]:signed(plan),
  [`data/value-comparison/${day}.json`]:{ok:true,date:day,unifiedPlan:signed({...plan,analysisComplete:false}),plans:{}}
 };
 for(const id of ['A','A2','B','B2']){
  files[`data/value-plans/${day}/plan-${id.toLowerCase()}.json`]={date:day,count:0,picks:[]};
  files[`data/value-comparison/${day}.json`].plans[id]={summary:{picks:0},picks:[]};
 }
 return {files,run:()=>verifyProspectivePublicationOutputs(day,{readBytes:p=>files[p]===undefined?undefined:Buffer.from(JSON.stringify(files[p]))}),signed};
}
test('coupled boundary accepts legitimate readiness enrichment and grants no authority',()=>{
 const r=fixture().run();assert.equal(r.ok,true);assert.equal(r.publicationAuthorized,false);assert.equal(r.resumeAuthorized,false);assert.equal(Object.keys(r.outputs).length,6);
});
test('rejects missing four-plan artifact',()=>{const f=fixture();delete f.files[`data/value-plans/${day}/plan-b2.json`];assert.throws(f.run,/publication_output_unavailable/);});
test('rejects failed comparison',()=>{const f=fixture();f.files[`data/value-comparison/${day}.json`].ok=false;assert.throws(f.run,/publication_output_invalid/);});
test('rejects count divergence',()=>{const f=fixture();f.files[`data/value-comparison/${day}.json`].plans.A2.summary.picks=1;assert.throws(f.run,/publication_plan_count_mismatch:A2/);});
test('rejects signed but inconsistent unified selections',()=>{
 const f=fixture(),c=f.files[`data/value-comparison/${day}.json`];const {projectionSignature,...body}=c.unifiedPlan;
 c.unifiedPlan=f.signed({...body,picks:[{pick:'1'}],count:1});assert.throws(f.run,/publication_projection_mismatch:picks/);
});
test('rejects invalid projection signature',()=>{const f=fixture();f.files[`data/value-unified/${day}/public-plan.json`].projectionSignature='0'.repeat(64);assert.throws(f.run,/production_projection_invalid/);});
test('rejects incorrect day and missing explicit comparison success',()=>{const f=fixture();const c=f.files[`data/value-comparison/${day}.json`];delete c.ok;assert.throws(f.run,/publication_comparison_not_ok/);c.date='2026-12-04';assert.throws(f.run,/publication_output_invalid/);});
