import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {digest} from '../value/unified-shadow.js';
import {validateMarketSelectedPlanAObservation} from '../value/market-selected-plan-a-observation.js';
import {stageMarketSelectedPlanACandidates} from './stage-market-selected-plan-a-candidates.mjs';
export function checkpointMarketSelectedPlanACandidates({root,day,env=process.env,clock=()=>new Date().toISOString()}){
 const git=(args,extra={})=>execFileSync('git',['-C',root,...args],{env:{...process.env,...extra},maxBuffer:64*1024*1024});
 const txt=(args,extra)=>git(args,extra).toString().trim();
 if(env.AIML_MARKET_SELECTED_PLAN_A_ENABLED!=='1')return {status:'NOT_APPLICABLE',publicationAuthorized:false};
 if(env.GITHUB_ACTIONS!=='true'||env.GITHUB_REF_NAME!=='main')throw Error('market_plan_a_checkpoint_writer_scope');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'market-plan-a-index-'));
 const alternate={GIT_INDEX_FILE:path.join(dir,'index')};
 const head=txt(['rev-parse','HEAD']);
 try{
  // Use a private index inherited by the existing staging validator. Never
  // consume or rewrite unrelated staged production changes.
  git(['read-tree',head],alternate);
  const old=process.env.GIT_INDEX_FILE;
  let staged;
  try{process.env.GIT_INDEX_FILE=alternate.GIT_INDEX_FILE;staged=stageMarketSelectedPlanACandidates({root,day,env,clock});}
  finally{if(old===undefined)delete process.env.GIT_INDEX_FILE;else process.env.GIT_INDEX_FILE=old;}
  if(!staged.files.length)return {...staged,publicationAuthorized:false};
  const expected=staged.files.map(p=>'A\t'+p).sort();
  const actual=txt(['diff','--cached','--no-renames','--name-status'],alternate).split('\n').sort();
  if(JSON.stringify(actual)!==JSON.stringify(expected))throw Error('market_plan_a_checkpoint_scope_mismatch');
  const tree=txt(['write-tree'],alternate);
  const evidence=staged.files.map(p=>{
   const bytes=git(['show',tree+':'+p]);
   const observation=validateMarketSelectedPlanAObservation(JSON.parse(bytes.toString('utf8')));
   if(p!=='data/market-selected-plan-a-candidates/'+day+'/'+observation.observationSignature+'.json'||observation.date!==day)throw Error('market_plan_a_checkpoint_path_mismatch');
   return {path:p,sha256:digest(bytes),observation};
  });
  const now=clock(),time=Date.parse(now);
  if(!Number.isFinite(time)||evidence.some(e=>time<Date.parse(e.observation.generatedAt)||e.observation.picks.some(p=>time>=Date.parse(p.kickoffUtc))))return {status:'HOLD',reason:'checkpoint_deadline_crossed',publicationAuthorized:false};
  if(txt(['rev-parse','HEAD'])!==head)throw Error('market_plan_a_checkpoint_head_changed');
  const commit=txt(['commit-tree',tree,'-p',head,'-m','Persist market-selected Plan A candidate evidence for '+day],{GIT_AUTHOR_DATE:now,GIT_COMMITTER_DATE:now});
  // No pull, merge, force, or rebase. A competing remote writer is a HOLD.
  const before=Date.parse(clock());
  if(!Number.isFinite(before)||before<time||evidence.some(e=>e.observation.picks.some(p=>before>=Date.parse(p.kickoffUtc))))return {status:'HOLD',reason:'push_deadline_crossed',publicationAuthorized:false};
  // Even an acknowledged push is not sufficient: confirm the exact remote tip.
  // A transport error can occur after acceptance. Never retry or rebase here.
  let pushAcknowledged=true,remote=null;
  try{git(['push','origin',commit+':refs/heads/main']);}
  catch{pushAcknowledged=false;}
  try{remote=txt(['ls-remote','--refs','origin','refs/heads/main']).split(/\s+/)[0]||null;}
  catch{/* No evidence of remote state: the caller must stop the writer. */}
  const after=Date.parse(clock());
  const receipt={commit,previousHead:head,remoteHead:remote,pushAcknowledged,files:evidence.map(({path,sha256})=>({path,sha256})),independentTrustedTimestamp:false,publicationAuthorized:false};
  if(remote!==commit){
   // A definite unchanged remote is safe to leave alone; any other tip or
   // unavailable readback is not safe for a later generic production push.
   const safe=remote===head&&!pushAcknowledged;
   return {...receipt,status:'HOLD',reason:safe?'candidate_push_not_accepted':'candidate_remote_state_unresolved',writerMayContinue:safe};
  }
  // Recover a lost acknowledgement only from exact remote readback.
  // No external timestamp authority is inferred from this result.
  git(['update-ref','HEAD',commit,head]);
  // Update only the newly committed candidate entries in the real index.
  git(['reset','-q',commit,'--',...staged.files]);
  const timely=Number.isFinite(after)&&after>=before&&evidence.every(e=>e.observation.picks.every(p=>after<Date.parse(p.kickoffUtc)));
  return {...receipt,status:timely?'REMOTE_CANDIDATE_COMMITTED':'HOLD',reason:timely?null:'remote_confirmation_deadline_unproven',writerMayContinue:true};
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const result=checkpointMarketSelectedPlanACandidates({root:process.cwd(),day:process.argv[2]});
 console.log(JSON.stringify(result));
 if(result.writerMayContinue===false)process.exitCode=2;
}
