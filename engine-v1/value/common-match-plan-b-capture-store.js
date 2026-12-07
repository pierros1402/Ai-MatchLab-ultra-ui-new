import fs from 'node:fs';
import path from 'node:path';
import {digest} from './unified-shadow.js';
import {readMarketSelectedPlanACandidate} from './market-selected-plan-a-capture-store.js';
import {projectCommonMatchPlanBFromCapture,validateCommonMatchPlanBObservation} from './common-match-plan-b.js';

function directory(root,day){
 if(typeof root!=='string'||!root.trim()||!/^\d{4}-\d{2}-\d{2}$/.test(day||'')||!Number.isFinite(Date.parse(day+'T00:00:00Z'))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day)throw Error('common_plan_b_capture_scope_invalid');
 const base=fs.realpathSync(root);
 let dir=base;
 for(const part of ['common-match-plan-b-candidates',day]){
  dir=path.join(dir,part);
  try{fs.mkdirSync(dir);}catch(e){if(e.code!=='EEXIST')throw e;}
  const st=fs.lstatSync(dir);
  if(!st.isDirectory()||st.isSymbolicLink()||fs.realpathSync(dir)!==dir)throw Error('common_plan_b_capture_path_escape');
 }
 return dir;
}
export function readCommonMatchPlanBCandidate(file,expectedSha256){
 const st=fs.lstatSync(file);
 if(!st.isFile()||st.isSymbolicLink())throw Error('common_plan_b_capture_file_invalid');
 const bytes=fs.readFileSync(file);
 if(!/^[a-f0-9]{64}$/.test(expectedSha256||'')||digest(bytes)!==expectedSha256)throw Error('common_plan_b_capture_bytes_mismatch');
 const observation=validateCommonMatchPlanBObservation(JSON.parse(bytes.toString('utf8')));
 if(path.basename(file)!==observation.observationSignature+'.json'||path.basename(path.dirname(file))!==observation.date)throw Error('common_plan_b_capture_filename_mismatch');
 return observation;
}
/** Reuse the exact already validated A producer capture; no second model pass.
 * This is a local candidate store, not proof of pre-kickoff Git custody. */
export function persistCommonMatchPlanBFromSharedCandidate({root,sourceFile,sourceSha256}){
 const source=readMarketSelectedPlanACandidate(sourceFile,sourceSha256);
 if(path.resolve(sourceFile)!==path.resolve(root,'market-selected-plan-a-candidates',source.date,source.observationSignature+'.json')||fs.realpathSync(sourceFile)!==path.join(fs.realpathSync(root),'market-selected-plan-a-candidates',source.date,source.observationSignature+'.json'))throw Error('common_plan_b_shared_candidate_path_invalid');
 const observation=projectCommonMatchPlanBFromCapture(source.sourceCapture);
 // Do not write unvalidated or secret-bearing copies. The shared producer
 // already screens these; enforce the boundary again on decoded inputs.
 const guard=(key,item)=>{
  if(/^(?:api[_-]?key|authorization|password|credentials?|secrets?|access[_-]?token|cookies?)$/i.test(key)&&item!=null&&item!=='')throw Error('common_plan_b_credential_field');
  if(typeof item==='string'&&/[?&](?:api[_-]?key|access_token)=/i.test(item))throw Error('common_plan_b_credential_query');
  return item;
 };
 JSON.stringify(observation,guard);
 for(const input of observation.sourceCapture.inputFiles)JSON.stringify(JSON.parse(input.rawUtf8),guard);
 const dir=directory(root,observation.date),bytes=Buffer.from(JSON.stringify(observation,null,2)+'\n'),sha256=digest(bytes);
 const file=path.join(dir,observation.observationSignature+'.json'),temp=fs.mkdtempSync(path.join(dir,'.capture-'));
 try{
  const pending=path.join(temp,'observation.json'),fd=fs.openSync(pending,'wx',0o600);
  try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  let created=true;
  try{fs.linkSync(pending,file);}catch(e){if(e.code!=='EEXIST')throw e;created=false;}
  readCommonMatchPlanBCandidate(file,sha256);
  return {file,sha256,observationSignature:observation.observationSignature,sourceCandidateSha256:sourceSha256,sourceCaptureSignature:observation.sourceCaptureSignature,created,publicationAuthorized:false};
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
}
