import test from 'node:test';
import assert from 'node:assert/strict';
import {buildThreePlanResearchReport} from './three-plan-research-report.js';
const scope={startDay:'2026-12-07',endDay:'2026-12-08',anchorsByPlan:{}};
test('missing evidence yields explicit unavailable plans, never certified zeros',()=>{
 const r=buildThreePlanResearchReport(scope);
 assert.equal(r.status,'NOT_AVAILABLE');assert.equal(r.calendarDays,2);assert.equal(r.comparisonAvailable,false);
 assert.deepEqual(r.plans.map(p=>p.label),['Plan A','Plan B','Plan C']);
 assert(r.plans.every(p=>p.summary===null&&p.byMarket===null&&p.zeroPicksCertified===false));
 assert.equal(r.publicationAuthorized,false);assert.deepEqual(buildThreePlanResearchReport(scope),r);
});
test('malformed anchor is isolated and does not fabricate the other plans',()=>{
 const r=buildThreePlanResearchReport({...scope,anchorsByPlan:{B:[{day:'2026-12-07',expectedSignature:'invalid'}]}});
 assert.equal(r.status,'HOLD');assert.deepEqual(r.plans.map(p=>p.status),['NOT_AVAILABLE','HOLD','NOT_AVAILABLE']);
 assert(r.plans.every(p=>p.summary===null));assert.equal(r.comparisonAvailable,false);
});
test('invalid range and unknown plan keys are rejected',()=>{
 for(const patch of [{startDay:'2026-02-30'},{endDay:'2026-12-06'},{anchorsByPlan:{D:[]}}])assert.throws(()=>buildThreePlanResearchReport({...scope,...patch}),/abc_report_/);
});
test('pinned but unavailable checkpoint cannot become a zero-pick result',()=>{
 const r=buildThreePlanResearchReport({...scope,anchorsByPlan:{A:[{day:'2026-12-07',expectedSignature:'0'.repeat(64)}]}});
 assert.equal(r.plans[0].status,'HOLD');assert.equal(r.plans[0].summary,null);assert.equal(r.performanceCertified,false);
});
