import fs from 'node:fs';
import path from 'node:path';
import { signature } from './unified-shadow.js';
import { projectCommonMatchPlanBDay } from './common-match-plan-b-day-journal.js';
import { reconcileCommonMatchPlanBTerminalTruth } from './common-match-plan-b-terminal-reconciliation.js';

const schema='ai-matchlab.common-match-plan-b-accepted-checkpoint.v1';
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function directory(root,day){
 if(typeof root!=='string'||!root.trim()||!/^\d{4}-\d{2}-\d{2}$/.test(day||'')||!Number.isFinite(Date.parse(day+'T00:00:00Z'))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day)throw Error('common_plan_b_checkpoint_scope_invalid');
 const base=fs.realpathSync(root);
 const dir=path.join(base,'common-match-plan-b-checkpoints',day);
 for(const p of [path.dirname(dir),dir])if(fs.existsSync(p)&&(!fs.lstatSync(p).isDirectory()||fs.lstatSync(p).isSymbolicLink()||fs.realpathSync(p)!==p))throw Error('common_plan_b_checkpoint_path_escape');
 return dir;
}
function readChain(dir,day){
 if(!fs.existsSync(dir))return [];
 const records=fs.readdirSync(dir).filter(n=>n.endsWith('.json')).sort().map(name=>{
  const file=path.join(dir,name),st=fs.lstatSync(file);
  if(!st.isFile()||st.isSymbolicLink())throw Error('common_plan_b_checkpoint_file_invalid');
  const record=JSON.parse(fs.readFileSync(file,'utf8'));
  const {checkpointSignature,...body}=record;
  if(record.schema!==schema||record.date!==day||record.publicationAuthorized!==false||!Number.isSafeInteger(record.sequence)||record.sequence<1||!hash(checkpointSignature)||signature(body)!==checkpointSignature||name!==String(record.sequence).padStart(10,'0')+'.json')throw Error('common_plan_b_checkpoint_corrupt');
  return record;
 });
 for(let i=0;i<records.length;i++){
  const r=records[i],previous=records[i-1];
  if(r.sequence!==i+1||r.previousCheckpointSignature!==(previous?.checkpointSignature??null)||!hash(r.journalSignature)||! /^[a-f0-9]{40}$/.test(r.head||''))throw Error('common_plan_b_checkpoint_chain_invalid');
 }
 return records;
}
/** Append only a candidate checkpoint, under a single-writer local lock.
 * expectedPreviousSignature is an external anchor, not chosen from mutable disk.
 * Caller must preserve it independently; this is not production authority. */
export function advanceCommonMatchPlanBCheckpoint({root,repoRoot,day,head,expectedPreviousSignature}){
 if(expectedPreviousSignature!==null&&!hash(expectedPreviousSignature))throw Error('common_plan_b_checkpoint_anchor_required');
 const dir=directory(root,day);fs.mkdirSync(dir,{recursive:true});
 const lock=path.join(dir,'.writer-lock');fs.mkdirSync(lock);
 try{
  const chain=readChain(dir,day),previous=chain.at(-1);
  if((previous?.checkpointSignature??null)!==expectedPreviousSignature)throw Error('common_plan_b_checkpoint_anchor_mismatch');
  // Independently reconstruct every accepted link, not only the mutable tip.
  for(let i=0;i<chain.length;i++){
   const r=chain[i],prior=chain[i-1];
   const p=prior?reconcileCommonMatchPlanBTerminalTruth({repoRoot,day,previousHead:prior.head,head:r.head}).journal:projectCommonMatchPlanBDay({repoRoot,head:r.head,day});
   if(!p||p.status!=='RESEARCH_ONLY'||p.reportSignature!==r.journalSignature)throw Error('common_plan_b_checkpoint_replay_mismatch');
  }
  if(previous?.head===head)return {status:'UNCHANGED',checkpoint:previous,publicationAuthorized:false};
  const reconciliation=previous?reconcileCommonMatchPlanBTerminalTruth({repoRoot,day,previousHead:previous.head,head}):null;
  const journal=previous?reconciliation.journal:projectCommonMatchPlanBDay({repoRoot,head,day});
  if(!journal||journal.status!=='RESEARCH_ONLY')return {status:'HOLD',reason:'journal_not_acceptable',reconciliation,publicationAuthorized:false};
  const body={schema,date:day,sequence:chain.length+1,head,previousCheckpointSignature:expectedPreviousSignature,journalSignature:journal.reportSignature,publicationAuthorized:false};
  const checkpoint={...body,checkpointSignature:signature(body)};
  const file=path.join(dir,String(body.sequence).padStart(10,'0')+'.json');
  const pending=path.join(lock,'pending.json');
  const fd=fs.openSync(pending,'wx',0o600);
  try{fs.writeFileSync(fd,JSON.stringify(checkpoint,null,2)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  fs.linkSync(pending,file);
  return {status:'ACCEPTED_CANDIDATE',checkpoint,publicationAuthorized:false};
 }finally{fs.rmSync(lock,{recursive:true,force:true});}
}

/** Read-only replay of externally pinned accepted candidate chain. */
export function readAcceptedCommonMatchPlanBDay({root,repoRoot,day,expectedSignature}){
 if(!hash(expectedSignature))throw Error('common_plan_b_checkpoint_anchor_required');
 const chain=readChain(directory(root,day),day);
 if(chain.at(-1)?.checkpointSignature!==expectedSignature)throw Error('common_plan_b_checkpoint_anchor_mismatch');
 let journal=null;
 for(let i=0;i<chain.length;i++){
  const r=chain[i],prior=chain[i-1];
  journal=prior?reconcileCommonMatchPlanBTerminalTruth({repoRoot,day,previousHead:prior.head,head:r.head}).journal:projectCommonMatchPlanBDay({repoRoot,head:r.head,day});
  if(!journal||journal.status!=='RESEARCH_ONLY'||journal.reportSignature!==r.journalSignature)throw Error('common_plan_b_checkpoint_replay_mismatch');
 }
 return {checkpoint:chain.at(-1),journal,publicationAuthorized:false};
}
