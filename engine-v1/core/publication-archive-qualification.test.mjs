import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {qualifyPublicationArchive} from './publication-archive-qualification.mjs';
function fixture(){
 const day='2026-12-05',sourceCommit='a'.repeat(40),runId='123',attempt='1',stage='publication-coupled-verified';
 const paths=[`data/value-unified/${day}/public-plan.json`,`data/value-comparison/${day}.json`,...['a','a2','b','b2'].map(id=>`data/value-plans/${day}/plan-${id}.json`)];
 const files=paths.map(path=>({path,sha256:'b'.repeat(64)}));
 const identity={schema:'ai-matchlab.history-checkpoint.v1',dayKey:day,stage,runId,attempt,sourceCommit,files,missingBaselineFiles:[]};
 const manifest={...identity,purpose:'recovery_evidence_only',publicationApproved:false};
 const reseal=()=>{const {schema,dayKey,stage,runId,attempt,sourceCommit,files,missingBaselineFiles}=manifest;manifest.fingerprint=createHash('sha256').update(JSON.stringify({schema,dayKey,stage,runId,attempt,sourceCommit,files,missingBaselineFiles})).digest('hex')};reseal();
 const archive={ok:true,archiveCommit:'c'.repeat(40),manifestPath:`checkpoints/${day}/${runId}/${attempt}/${stage}/manifest.json`,fileCount:files.length};
 const receipt={ok:true,day,stage:'unified_comparison_verified',publicationAuthorized:false,resumeAuthorized:false,outputs:Object.fromEntries(files.map(f=>[f.path,f.sha256]))};
 return {day,sourceCommit,runId,attempt,manifest,archive,receipt,reseal};
}
test('exact manifest and receipt qualify as evidence only',()=>{const r=qualifyPublicationArchive(fixture());assert.equal(r.publicationAuthorized,false);assert.equal(r.resumeAuthorized,false);assert.equal(Object.keys(r.outputs).length,6)});
for(const [name,mutate,reason] of [
 ['wrong source',f=>{f.manifest.sourceCommit='d'.repeat(40);f.reseal()},/manifest_invalid/],
 ['wrong attempt',f=>{f.manifest.attempt='2';f.reseal()},/manifest_invalid/],
 ['mutable ref',f=>{f.archive.archiveCommit='main'},/locator_invalid/],
 ['wrong locator',f=>{f.archive.manifestPath='other/manifest.json'},/locator_invalid/],
 ['forged authority',f=>{f.receipt.resumeAuthorized=true},/receipt_invalid/],
 ['changed bytes',f=>{f.manifest.files[0].sha256='d'.repeat(64);f.reseal()},/output_mismatch/],
 ['missing output',f=>{f.manifest.files.pop();f.archive.fileCount--;f.reseal()},/output_mismatch/],
 ['duplicate path',f=>{f.manifest.files.push(f.manifest.files[0]);f.archive.fileCount++;f.reseal()},/duplicate_path/],
 ['stale fingerprint',f=>{f.manifest.files[0].sha256='d'.repeat(64)},/fingerprint_invalid/],
 ['extra receipt path',f=>{f.receipt.outputs['data/other.json']='b'.repeat(64)},/receipt_invalid/],
 ['missing baseline',f=>{f.manifest.missingBaselineFiles.push(f.manifest.files[0].path);f.reseal()},/output_mismatch/]
])test(name,()=>{const f=fixture();mutate(f);assert.throws(()=>qualifyPublicationArchive(f),reason)});
