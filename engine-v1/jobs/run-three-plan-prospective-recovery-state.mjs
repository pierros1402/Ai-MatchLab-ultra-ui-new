import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {signature} from '../value/unified-shadow.js';
import {runProspectiveRecovery} from './run-three-plan-prospective-recovery.mjs';

const dayValid=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const hold=reason=>({status:'HOLD',reason,publicationAuthorized:false});
const inside=(a,b)=>{const r=path.relative(a,b);return r===''||(!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep));};
const schema='ai-matchlab.three-plan-prospective-recovery-state.v1';
/** Single-writer state for an externally serialized worker. No lock lease,
 * stale-lock removal, scheduler installation, remote durability or API grant.
 * Atomic rename is the checkpoint boundary; replay of the preceding cursor
 * after interruption is safe because the artifact producer is idempotent. */
export function runProspectiveRecoveryWithState({env=process.env,clock=()=>new Date(),run=runProspectiveRecovery}={}){
 if(env.AIML_THREE_PLAN_PROSPECTIVE_STATE_ENABLED!=='1')return {status:'DISABLED',publicationAuthorized:false};
 if(env.AIML_THREE_PLAN_PROSPECTIVE_RECOVERY_ENABLED!=='1'||env.AIML_THREE_PLAN_PROSPECTIVE_PRODUCER_ENABLED!=='1'||env.AIML_THREE_PLAN_PROSPECTIVE_MATERIALIZE_ENABLED!=='1')return hold('authority_incomplete');
 const start=env.AIML_THREE_PLAN_PROSPECTIVE_START_DAY,base=env.AIML_THREE_PLAN_PROSPECTIVE_STATE_BASE;
 if(!dayValid(start)||env.AIML_THREE_PLAN_PROSPECTIVE_RECOVERY_CURSOR!==undefined)return hold('state_scope_invalid');
 try{
  if(typeof base!=='string'||!path.isAbsolute(base)||fs.realpathSync(base)!==base||!fs.statSync(base).isDirectory())return hold('state_base_invalid');
  const repo=fs.realpathSync(env.AIML_THREE_PLAN_PROSPECTIVE_REPO_ROOT),output=fs.realpathSync(env.AIML_THREE_PLAN_PROSPECTIVE_OUTPUT_BASE);
  if([repo,output].some(p=>inside(p,base)||inside(base,p)))return hold('state_scope_overlap');
  const file=path.join(base,'recovery-state.json');
  let previous=null,oldBytes=null;
  try{
   const st=fs.lstatSync(file);
   if(!st.isFile()||st.isSymbolicLink()||st.size>65536)return hold('state_file_invalid');
   oldBytes=fs.readFileSync(file);
   if(oldBytes.length>65536)return hold('state_file_invalid');
   const {stateSignature,...body}=JSON.parse(oldBytes.toString('utf8'));
   if(signature(body)!==stateSignature||body.schema!==schema||body.startDay!==start||!dayValid(body.nextCursor)||body.nextCursor<start||!dayValid(body.operationalDay)||body.nextCursor>body.operationalDay||!Number.isSafeInteger(body.sequence)||body.sequence<1||body.publicationAuthorized!==false)return hold('state_integrity_invalid');
   previous=body;
  }catch(e){if(e.code!=='ENOENT'||oldBytes!==null)return hold('state_read_failed');}
  const result=run({env:{...env,AIML_THREE_PLAN_PROSPECTIVE_RECOVERY_CURSOR:previous?.nextCursor??start},clock});
  if(result?.status==='NOT_DUE'&&result.publicationAuthorized===false)return result;
  if(!['HOLD','RECOVERY_BATCH_VERIFIED'].includes(result?.status)||result.publicationAuthorized!==false||!dayValid(result.operationalDay)||!dayValid(result.nextCursor)||result.nextCursor<start||result.nextCursor>result.operationalDay||!Array.isArray(result.results)||!result.results.length||result.results.length>15||result.results[0].day!==result.operationalDay||new Set(result.results.map(r=>r.day)).size!==result.results.length||result.results.some(r=>!dayValid(r.day)||r.day<start||r.day>result.operationalDay||r.publicationAuthorized!==false||!['HOLD','MATERIALIZED','UNCHANGED'].includes(r.status))||(result.status==='HOLD')!==result.results.some(r=>r.status==='HOLD'))return hold('state_batch_invalid');
  if(previous&&result.operationalDay<previous.operationalDay)return hold('state_clock_regressed');
  const body={schema,startDay:start,sequence:(previous?.sequence??0)+1,operationalDay:result.operationalDay,nextCursor:result.nextCursor,lastBatch:result.results.map(r=>({day:r.day,status:r.status,...(r.status==='HOLD'?{reason:String(r.reason??'unknown').slice(0,200)}:{sha256:r.sha256})})),publicationAuthorized:false};
  const bytes=Buffer.from(JSON.stringify({...body,stateSignature:signature(body)},null,2)+'\n');
  const temp=fs.mkdtempSync(path.join(base,'.state-'));
  try{
   const pending=path.join(temp,'state.json'),fd=fs.openSync(pending,'wx',0o600);
   try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
   // Detect a competing state change. External single-writer serialization
   // remains required; this readback is not a cross-process CAS primitive.
   let current=null;
   try{const st=fs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.size>65536)return hold('state_changed');current=fs.readFileSync(file);}catch(e){if(e.code!=='ENOENT')throw e;}
   if((current===null)!==(oldBytes===null)||(current&& !current.equals(oldBytes)))return hold('state_changed');
   fs.renameSync(pending,file);
   const dir=fs.openSync(base,'r');try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}
   if(!fs.readFileSync(file).equals(bytes))return hold('state_readback_failed');
   return {...result,stateSequence:body.sequence,stateCheckpointVerified:true};
  }finally{fs.rmSync(temp,{recursive:true,force:true});}
 }catch{return hold('state_operation_failed');}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const r=runProspectiveRecoveryWithState();console.log(JSON.stringify(r));if(r.status==='HOLD')process.exitCode=2;
}
