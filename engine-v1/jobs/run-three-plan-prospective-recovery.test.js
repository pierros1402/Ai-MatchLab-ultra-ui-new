import test from 'node:test';
import assert from 'node:assert/strict';
import {runProspectiveRecovery} from './run-three-plan-prospective-recovery.mjs';
const head='a'.repeat(40),env={AIML_THREE_PLAN_PROSPECTIVE_RECOVERY_ENABLED:'1',AIML_THREE_PLAN_PROSPECTIVE_PRODUCER_ENABLED:'1',AIML_THREE_PLAN_PROSPECTIVE_MATERIALIZE_ENABLED:'1',AIML_THREE_PLAN_PROSPECTIVE_START_DAY:'2026-12-01',AIML_THREE_PLAN_PROSPECTIVE_HEAD:head,AIML_THREE_PLAN_PROSPECTIVE_RECOVERY_LIMIT:'2'};
const clock=()=>new Date('2026-12-09T22:01:00Z');
const success=({day})=>({status:'UNCHANGED',day,head,file:'/tmp/'+day+'.json',sha256:'b'.repeat(64),publicationAuthorized:false});
test('default off and incomplete authority never call producer',()=>{
 const build=()=>{throw Error('must not call')};assert.equal(runProspectiveRecovery({env:{},build}).status,'DISABLED');assert.equal(runProspectiveRecovery({env:{...env,AIML_THREE_PLAN_PROSPECTIVE_MATERIALIZE_ENABLED:'0'},build}).reason,'authority_incomplete');
});
test('Athens today first, bounded historical rotation, failed day does not block others',()=>{
 const r=runProspectiveRecovery({env,clock,build:o=>o.day==='2026-12-01'?{status:'HOLD',reason:'missing',publicationAuthorized:false}:success(o)});
 assert.deepEqual(r.results.map(x=>x.day),['2026-12-10','2026-12-01','2026-12-02']);assert.equal(r.status,'HOLD');assert.equal(r.results[2].status,'UNCHANGED');assert.equal(r.nextCursor,'2026-12-03');assert.equal(r.deferredHistoricalDays,7);
 const q=runProspectiveRecovery({env:{...env,AIML_THREE_PLAN_PROSPECTIVE_RECOVERY_CURSOR:'2026-12-09'},clock,build:success});assert.deepEqual(q.results.map(x=>x.day),['2026-12-10','2026-12-09','2026-12-01']);assert.equal(q.nextCursor,'2026-12-02');
});
test('producer exception or unauthorized response holds but independent work continues',()=>{
 const r=runProspectiveRecovery({env,clock,build:o=>{if(o.day==='2026-12-10')throw Error('interruption');if(o.day==='2026-12-01')return {...success(o),publicationAuthorized:true};return success(o);}});assert.deepEqual(r.results.map(x=>x.status),['HOLD','HOLD','UNCHANGED']);
});
test('invalid date, limit, future start and same-day startup',()=>{
 assert.equal(runProspectiveRecovery({env:{...env,AIML_THREE_PLAN_PROSPECTIVE_START_DAY:'2026-02-30'},clock,build:success}).status,'HOLD');assert.equal(runProspectiveRecovery({env:{...env,AIML_THREE_PLAN_PROSPECTIVE_RECOVERY_LIMIT:'15'},clock,build:success}).status,'HOLD');
 assert.equal(runProspectiveRecovery({env:{...env,AIML_THREE_PLAN_PROSPECTIVE_START_DAY:'2026-12-11'},clock,build:success}).status,'NOT_DUE');
 const r=runProspectiveRecovery({env:{...env,AIML_THREE_PLAN_PROSPECTIVE_START_DAY:'2026-12-10'},clock,build:success});assert.equal(r.results.length,1);assert.equal(r.status,'RECOVERY_BATCH_VERIFIED');
});
