import test from 'node:test';
import assert from 'node:assert/strict';
import {assertThreePlanTimestampWindow as check} from './three-plan-research-report-timestamp-window.js';
const at='2026-12-08T19:48:20.000Z',before='2026-12-08T19:48:19.000Z',after='2026-12-08T19:48:21.000Z';
const base={observedAt:at,generatedAt:before,committedAt:before,kickoffs:[after]};
test('strict shared time window preserves zero-pick and exact boundary semantics',()=>{
 assert.equal(check(base).publicationAuthorized,false);
 assert.equal(check({...base,kickoffs:[]}).observedAt,at);
 for(const patch of [{kickoffs:[at]},{kickoffs:[before,after]},{generatedAt:after},{committedAt:after},{accuracyMs:1000},{accuracyMs:-1},{accuracyMs:NaN},{kickoffs:['invalid']},{observedAt:'2026-12-08T19:48:20Z'}])assert.throws(()=>check({...base,...patch}));
 assert.equal(check({...base,accuracyMs:999}).latestPossibleAt,'2026-12-08T19:48:20.999Z');
});

test('Git percent-cI offsets and existing source timestamps preserve instant semantics',()=>{
 const result=check({...base,committedAt:'2026-12-08T21:48:19+02:00',generatedAt:'2026-12-08T19:48:19Z',kickoffs:['2026-12-08T21:48:21+02:00']});
 assert.equal(result.observedAt,at);
 assert.throws(()=>check({...base,committedAt:'2026-12-08T21:48:21+02:00'}));
 assert.throws(()=>check({...base,kickoffs:['2026-12-08T21:48:20+02:00']}));
 assert.throws(()=>check({...base,committedAt:'invalid'}));
});
