// Uses the existing history writer under its caller's writer admission.
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {preserveHistoryCheckpoint,verifyHistoryCheckpoint,writeHistoryJsonAtomic} from '../engine-v1/storage/history-preservation.js';
import {qualifyPublicationArchive} from '../engine-v1/core/publication-archive-qualification.mjs';
import {verifyProspectivePublicationOutputs} from './verify-prospective-publication-outputs.mjs';

export function capturePublicationArchive(day,{
 env=process.env,verifyOutputs=verifyProspectivePublicationOutputs,
 head=()=>execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
 preserve=preserveHistoryCheckpoint,verifyArchive=verifyHistoryCheckpoint
}={}){
 if(env.HISTORY_PRESERVATION_REQUIRED!=='1')return {enabled:false,publicationAuthorized:false,resumeAuthorized:false};
 const runId=env.GITHUB_RUN_ID,attempt=env.GITHUB_RUN_ATTEMPT||'1';
 if(!/^\d+$/.test(runId||'')||!/^\d+$/.test(attempt))throw Error('publication_archive_run_context_required');
 const sourceCommit=head(),receipt=verifyOutputs(day);
 const archive=preserve({dayKey:day,stage:'publication-coupled-verified',runId,attempt});
 const manifest=verifyArchive({ref:archive.archiveCommit,manifestPath:archive.manifestPath});
 const result=qualifyPublicationArchive({day,sourceCommit,runId,attempt,archive,manifest,receipt});
 if(head()!==sourceCommit||JSON.stringify(verifyOutputs(day).outputs)!==JSON.stringify(receipt.outputs))throw Error('publication_archive_workspace_drift');
 return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const result=capturePublicationArchive(process.argv[2]);
 if(result.enabled!==false){
  if(!process.env.RUNNER_TEMP)throw Error('publication_archive_runner_temp_required');
  writeHistoryJsonAtomic(path.join(process.env.RUNNER_TEMP,'publication-archive-receipt.json'),result);
 }
 console.log(JSON.stringify(result));
}
