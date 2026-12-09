import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {loadThreePlanResearchApiConfig} from '../api/three-plan-research.js';
import {createThreePlanCombinedIssuer} from '../value/three-plan-research-report-combined-issuer.js';
import {collectThreePlanCombinedEvidence} from '../value/three-plan-research-report-combined-collector.js';

// Research-only workflow boundary. Never authorize publication or replace
// the independent Ed25519 receipt path. Missing issuer/storage is a HOLD.
export async function collectThreePlanWorkflowCombined({day,env=process.env,root=process.cwd(),loadConfig=loadThreePlanResearchApiConfig,collect=collectThreePlanCombinedEvidence,clock=Date.now,git=args=>execFileSync('git',['-C',root,...args],{timeout:20000,maxBuffer:1024*1024}).toString().trim()}={}){
 const hold=reason=>({status:'HOLD',reason,publicationAuthorized:false});
 if(env.AIML_THREE_PLAN_COMBINED_WORKFLOW_ENABLED!=='1')return {status:'DISABLED',publicationAuthorized:false};
 if(env.GITHUB_ACTIONS!=='true'||env.GITHUB_REF_NAME!=='main'||env.GITHUB_REPOSITORY!=='pierros1402/Ai-MatchLab-ultra-ui-new')return hold('workflow_scope');
 if(['AIML_MARKET_SELECTED_PLAN_A_ENABLED','AIML_COMMON_MATCH_PLAN_B_CHECKPOINT_ENABLED','AIML_SHADOW_PLAN_C_CHECKPOINT_ENABLED','AIML_THREE_PLAN_COMBINED_COLLECTION_ENABLED','AIML_THREE_PLAN_COMBINED_STORE_ENABLED'].some(k=>env[k]!=='1'))return hold('workflow_authority_incomplete');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day||'')||!Number.isFinite(Date.parse(day+'T00:00:00Z'))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day)return hold('workflow_day_invalid');
 try{
  const config=loadConfig(env);
  if(fs.realpathSync(config.repoRoot)!==fs.realpathSync(root)||config.expectedRepository!==env.GITHUB_REPOSITORY)return hold('workflow_config_scope');
  const head=git(['rev-parse','HEAD']);
  if(!/^[a-f0-9]{40}$/.test(head)||git(['ls-remote','--refs','origin','refs/heads/main']).split(/\s+/)[0]!==head)return hold('workflow_remote_head_unconfirmed');
  const issue=createThreePlanCombinedIssuer({env});
  // Without a separately enabled endpoint, replay only.
  const days=[day];
  let deferred=0;
  const started=clock();
  if(env.AIML_THREE_PLAN_COMBINED_RECOVERY_ENABLED==='1'){
   // Enumerate committed candidate days, not a rolling lookback that loses
   // old unfinished work. Explicit prospective start is mandatory.
   const from=env.AIML_THREE_PLAN_COMBINED_RECOVERY_START_DAY;
   if(!/^\d{4}-\d{2}-\d{2}$/.test(from||'')||!Number.isFinite(Date.parse(from+'T00:00:00Z'))||new Date(from+'T00:00:00Z').toISOString().slice(0,10)!==from||from>day)return hold('workflow_recovery_start_invalid');
   const paths=git(['ls-tree','-r','--name-only',head,'--','data/market-selected-plan-a-candidates/','data/common-match-plan-b-candidates/','data/shadow-plan-c-candidates/']);
   const found=new Set();
   for(const p of paths.split('\n').filter(Boolean)){
    const m=p.match(/^data\/(?:market-selected-plan-a|common-match-plan-b|shadow-plan-c)-candidates\/(\d{4}-\d{2}-\d{2})\//);
    if(!m)throw Error('workflow_recovery_path_invalid');
    const d=m[1];
    if(!Number.isFinite(Date.parse(d+'T00:00:00Z'))||new Date(d+'T00:00:00Z').toISOString().slice(0,10)!==d)throw Error('workflow_recovery_day_invalid');
    if(d>=from&&d<day)found.add(d);
   }
   // Rotate historical batches by durable cycle identity (GitHub run number).
   // Every eligible day remains discoverable; no age-based expiry.
   const historical=[...found].sort();
   const batchSize=8;
   if(historical.length>batchSize){
    const cycle=Number(env.GITHUB_RUN_NUMBER);
    if(!Number.isSafeInteger(cycle)||cycle<1)return hold('workflow_recovery_cycle_invalid');
    const offset=((cycle-1)%historical.length);
    const rotated=[...historical.slice(offset),...historical.slice(0,offset)];
    days.push(...rotated.slice(0,batchSize));
    deferred=historical.length-batchSize;
   }else days.push(...historical);
  }
  const results=[];
  for(const d of days){
   if(d!==day&&clock()-started>=180000){results.push({day:d,status:'HOLD',reason:'recovery_budget_deferred'});continue;}
   try{
    if(git(['ls-remote','--refs','origin','refs/heads/main']).split(/\s+/)[0]!==head){results.push({day:d,status:'HOLD',reason:'remote_head_changed'});continue;}
    const r=await collect({scope:{repoRoot:config.repoRoot,head,day:d,expectedRepository:config.expectedRepository},root:env.AIML_THREE_PLAN_COMBINED_STORE_ROOT,checkpointRoot:config.root,env,...(issue?{issue}:{})});
    if(r.publicationAuthorized!==false||r.independentRemoteObservationVerified!==false||!['HOLD','COMBINED_RESEARCH_COLLECTION_VERIFIED'].includes(r.status))throw Error('workflow_combined_unavailable');
    results.push({day:d,status:r.status,inventorySignature:r.inventorySignature,admissionSha256:r.admissionSha256,count:r.entries.length,pendingCount:r.pending?.length??0,missingPlans:r.missingPlans??[]});
   }catch{results.push({day:d,status:'HOLD',reason:'collection_failed'});}
  }
  const current=results[0];
  if(deferred||results.some(r=>r.status==='HOLD'))return {...hold('workflow_combined_partial'),head,day,verifiedCount:current.count??0,pendingCount:current.pendingCount??0,missingPlans:current.missingPlans??[],deferredHistoricalDays:deferred,days:results};
  return {status:current.status,head,day,inventorySignature:current.inventorySignature,admissionSha256:current.admissionSha256,count:current.count,days:results,independentRemoteObservationVerified:false,publicationAuthorized:false};
 }catch{return hold('workflow_combined_collection_failed');}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const r=await collectThreePlanWorkflowCombined({day:process.argv[2]});
 console.log(JSON.stringify(r));
 if(r.status==='HOLD')console.error('::warning::Three-plan combined research evidence HOLD; legacy publication remains independent');
}
