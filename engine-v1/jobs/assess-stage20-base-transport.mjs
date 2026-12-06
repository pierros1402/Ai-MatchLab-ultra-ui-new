// Read-only admission assessment. Never transports payload or raw inventories.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {verifyDataInventory} from '../core/daily-resume-complete-data-inventory.mjs';
import {evaluateStage20CapturePaths} from '../core/daily-resume-stage20-admission.mjs';

export function assessStage20BaseTransport(inventory, dayKey) {
  if (!verifyDataInventory(inventory).ok || inventory.dayKey !== dayKey) throw Error('base_inventory_binding_invalid');
  let rejectedCount=0, approvedCount=0, rejectedBytes=0, approvedBytes=0;
  // Existing delta policy is deliberately not widened to admit complete bases.
  // Partition only for evaluating the existing per-request count ceiling.
  for(let offset=0;offset<inventory.files.length;offset+=10000){
    const rows=inventory.files.slice(offset,offset+10000);
    const verdict=evaluateStage20CapturePaths({dayKey,paths:rows.map(r=>r.path)});
    if(!verdict.ok && !verdict.rejected.length) throw Error('base_path_assessment_invalid');
    const denied=new Set(verdict.rejected);
    for(const row of rows){
      if(denied.has(row.path)){rejectedCount++;rejectedBytes+=row.bytes;}
      else {approvedCount++;approvedBytes+=row.bytes;}
    }
  }
  return {schema:'ai-matchlab.stage20-base-transport-assessment.v1',dayKey,
    sourceCommit:inventory.sourceCommit,inventorySha256:inventory.manifestSha256,
    fileCount:inventory.fileCount,totalBytes:inventory.totalBytes,
    approvedCount,rejectedCount,approvedBytes,rejectedBytes,
    existingPathPolicySatisfied:rejectedCount===0,
    completeBaseTransportAuthorized:false,resumeAuthorized:false,publicationAuthorized:false};
}
if(process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  try{
    const [day]=process.argv.slice(2);
    if(process.argv.length!==3 || !process.env.RUNNER_TEMP)throw Error('base_assessment_usage');
    const temp=fs.realpathSync(process.env.RUNNER_TEMP),root=fs.realpathSync(process.cwd());
    if(temp===root||temp.startsWith(root+path.sep))throw Error('external_temp_required');
    const file=path.join(temp,'aiml-stage20-pre.json');
    if(!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink())throw Error('invalid_inventory_file');
    const result=assessStage20BaseTransport(JSON.parse(fs.readFileSync(file,'utf8')),day);
    console.log('STAGE20_BASE_TRANSPORT_ASSESSMENT='+JSON.stringify(result));
    fs.writeFileSync(path.join(temp,'aiml-stage20-base-assessment.json'),JSON.stringify(result),{flag:'wx',mode:0o600});
  }catch(e){console.error('STAGE20_BASE_TRANSPORT_ASSESSMENT_DENIED');process.exitCode=1;}
}
