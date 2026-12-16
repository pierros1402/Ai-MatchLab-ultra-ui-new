import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {digest,signature} from '../value/unified-shadow.js';
import {projectPinnedProspectivePreview,readPinnedProspectivePreview,createThreePlanProspectivePreviewHandler} from './three-plan-prospective-preview.js';
const day='2026-12-07',head='a'.repeat(40);
const empty={picks:0,uniqueMatches:0,wins:0,losses:0,settled:0,voids:0,unresolved:0,hitRate:null};
function fixture(){
 const p={schema:'ai-matchlab.three-plan-prospective-candidate.v1',date:day,status:'RESEARCH_CANDIDATE',publicationAuthorized:false,performanceCertified:false,zeroPicksCertified:false,independentTrustedTimestamp:false,plans:['Plan A','Plan B','Plan C'].map((label,i)=>({label,status:'RESEARCH_ONLY',picks:[],summary:{...empty},byMarket:Object.fromEntries(['OU25','BTTS','1X2'].map(m=>[m,{...empty}])),commonMatchCount:i===1?0:null}))};
 const c={schema:'ai-matchlab.three-plan-prospective-custody.v1',status:'GIT_CUSTODY_VERIFIED_RESEARCH_ONLY',day,head,proofs:[0,1,2].map(()=>({head,status:'ORIGINAL_GIT_BYTES_VERIFIED',count:0,publicationAuthorized:false,independentTrustedTimestamp:false,privateField:'not exposed'})),projection:{...p,projectionSignature:signature(p)},publicationAuthorized:false,independentTrustedTimestamp:false};
 return {...c,custodySignature:signature(c)};
}
test('only public research fields returned; no certified zero or time',()=>{
 const p=projectPinnedProspectivePreview(fixture(),day);
 assert.equal(p.status,'RESEARCH_ONLY');assert.equal(p.plans.length,3);assert.equal(p.zeroPicksCertified,false);assert.equal(p.independentTrustedTimestamp,false);assert.equal(p.proofs,undefined);assert(!JSON.stringify(p).includes('privateField'));
});
test('tampering or wrong day rejected',()=>{
 const p=fixture();p.projection.plans[0].summary.wins=1;assert.throws(()=>projectPinnedProspectivePreview(p,day));assert.throws(()=>projectPinnedProspectivePreview(fixture(),'2026-12-08'));
});
test('exact bytes required; no missing or wrong-day fallback',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'abc-preview-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'custody.json'),bytes=Buffer.from(JSON.stringify(fixture()));fs.writeFileSync(file,bytes);
 const env={AIML_THREE_PLAN_PROSPECTIVE_FILE:file,AIML_THREE_PLAN_PROSPECTIVE_SHA256:digest(bytes)};
 assert.equal(readPinnedProspectivePreview({},day),null);assert.equal(readPinnedProspectivePreview(env,day).date,day);assert.equal(readPinnedProspectivePreview(env,'2026-12-08'),null);
 fs.appendFileSync(file,' ');assert.throws(()=>readPinnedProspectivePreview(env,day),/pin_mismatch/);
});
test('HTTP handler distinguishes disabled, invalid, missing, hold and admitted',()=>{
 const run=(enabled,read,query={date:day})=>{const out={code:200};const res={set(){},status(n){out.code=n;return this;},json(p){out.body=p;return this;}};createThreePlanProspectivePreviewHandler({enabled:()=>enabled,read})({query},res);return out;};
 assert.equal(run(false,()=>{throw Error()}).code,404);assert.equal(run(true,()=>null,{date:'bad'}).code,400);assert.equal(run(true,()=>null).code,404);assert.equal(run(true,()=>{throw Error()}).code,503);assert.equal(run(true,()=>projectPinnedProspectivePreview(fixture(),day)).code,200);
});
