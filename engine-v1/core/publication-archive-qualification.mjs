// Bind a coupled-stage receipt to the existing durable history manifest.
 // This is evidence qualification only, never permission to restore or publish.
import {createHash} from 'node:crypto';
const hash=x=>createHash('sha256').update(x).digest('hex');
const oid=/^[a-f0-9]{40}$/;
const sha=/^[a-f0-9]{64}$/;
export function qualifyPublicationArchive({day,sourceCommit,runId,attempt,archive,manifest,receipt}={}){
 if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day||!oid.test(sourceCommit||'')||!/^\d+$/.test(runId||'')||!/^\d+$/.test(attempt||''))throw Error('publication_archive_context_invalid');
 const stage='publication-coupled-verified';
 const manifestPath=`checkpoints/${day}/${runId}/${attempt}/${stage}/manifest.json`;
 if(archive?.ok!==true||!oid.test(archive.archiveCommit||'')||archive.manifestPath!==manifestPath)throw Error('publication_archive_locator_invalid');
 if(manifest?.schema!=='ai-matchlab.history-checkpoint.v1'||manifest.dayKey!==day||manifest.sourceCommit!==sourceCommit||manifest.runId!==runId||manifest.attempt!==attempt||manifest.stage!==stage||manifest.publicationApproved!==false||manifest.purpose!=='recovery_evidence_only'||!Array.isArray(manifest.files)||!Array.isArray(manifest.missingBaselineFiles))throw Error('publication_archive_manifest_invalid');
 const {schema,dayKey,files,missingBaselineFiles}=manifest;
 const identity={schema,dayKey,stage,runId,attempt,sourceCommit,files,missingBaselineFiles};
 if(hash(JSON.stringify(identity))!==manifest.fingerprint||archive.fileCount!==files.length)throw Error('publication_archive_fingerprint_invalid');
 const expected=[`data/value-unified/${day}/public-plan.json`,`data/value-comparison/${day}.json`,...['a','a2','b','b2'].map(id=>`data/value-plans/${day}/plan-${id}.json`)].sort();
 if(receipt?.ok!==true||receipt.day!==day||receipt.stage!=='unified_comparison_verified'||receipt.publicationAuthorized!==false||receipt.resumeAuthorized!==false||Object.keys(receipt.outputs||{}).sort().join('\n')!==expected.join('\n'))throw Error('publication_archive_receipt_invalid');
 const byPath=new Map();
 for(const file of files){if(typeof file?.path!=='string'||byPath.has(file.path))throw Error('publication_archive_duplicate_path');byPath.set(file.path,file);}
 for(const p of expected){
  if(!sha.test(receipt.outputs[p]||'')||byPath.get(p)?.sha256!==receipt.outputs[p]||missingBaselineFiles.includes(p))throw Error('publication_archive_output_mismatch:'+p);
 }
 return {schema:'ai-matchlab.publication-archive-receipt.v1',day,sourceCommit,runId,attempt,stage,archiveCommit:archive.archiveCommit,manifestPath,manifestFingerprint:manifest.fingerprint,outputs:receipt.outputs,publicationAuthorized:false,resumeAuthorized:false};
}
