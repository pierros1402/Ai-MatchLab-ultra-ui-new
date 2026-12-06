import test from 'node:test';
import assert from 'node:assert/strict';
import {runPublicationComparisonStage} from './run-publication-comparison-stage.mjs';
const day='2026-12-05',receipt={ok:true,day,publicationAuthorized:false,resumeAuthorized:false};
const base={today:()=>day,verify:()=>receipt,log:()=>{}};
const temporary=()=>({error:Object.assign(Error('temporary'),{code:'EAGAIN'})});
test('successful stage executes exact producer then verifies outputs',()=>{
 const calls=[];const r=runPublicationComparisonStage(day,{...base,run:(...args)=>{calls.push(args);return {status:0}}});
 assert.equal(r.attempts,1);assert.deepEqual(calls[0][1],['engine-v1/jobs/build-value-plan-comparison-day.js','--date='+day,'--write']);assert.equal(r.publicationAuthorized,false);
});
test('temporary spawn failure retries only comparison once',()=>{
 let n=0,v=0;const r=runPublicationComparisonStage(day,{...base,run:()=>++n===1?temporary():{status:0},verify:()=>{v++;return receipt}});
 assert.equal(r.attempts,2);assert.equal(n,2);assert.equal(v,1);
});
test('retry budget exhausted after two temporary spawn errors',()=>{let n=0;assert.throws(()=>runPublicationComparisonStage(day,{...base,run:()=>{n++;return temporary()}}),/temporary/);assert.equal(n,2)});
test('logical failure and interruption never retry or verify',()=>{
 for(const failure of [{status:1},{status:null,signal:'SIGTERM'},{error:Object.assign(Error('denied'),{code:'EACCES'})}]){
  let n=0;assert.throws(()=>runPublicationComparisonStage(day,{...base,run:()=>{n++;return failure},verify:()=>assert.fail('verify not allowed')}));assert.equal(n,1);
 }
});
test('midnight rollover after producer blocks verification',()=>{let current=day;assert.throws(()=>runPublicationComparisonStage(day,{...base,today:()=>current,run:()=>{current='2026-12-06';return {status:0}},verify:()=>assert.fail('verify not allowed')}),/outside_prospective_window/)});
test('midnight rollover between attempts blocks retry',()=>{let current=day,n=0;assert.throws(()=>runPublicationComparisonStage(day,{...base,today:()=>current,run:()=>{n++;current='2026-12-06';return temporary()}}),/outside_prospective_window/);assert.equal(n,1)});
test('invalid output or forged authority fails closed',()=>{for(const r of [{...receipt,ok:false},{...receipt,day:'2026-12-04'},{...receipt,publicationAuthorized:true},{...receipt,resumeAuthorized:true}])assert.throws(()=>runPublicationComparisonStage(day,{...base,run:()=>({status:0}),verify:()=>r}),/boundary_not_verified/)});
test('invalid days never invoke producer',()=>{for(const d of ['2026-02-30','2026-12-04','2026-12-07','bad'])assert.throws(()=>runPublicationComparisonStage(d,{...base,run:()=>assert.fail('producer not allowed')}),/outside_prospective_window/)});
