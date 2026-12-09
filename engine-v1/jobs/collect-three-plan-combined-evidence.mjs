import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {loadThreePlanResearchApiConfig} from '../api/three-plan-research.js';
import {createThreePlanCombinedIssuer} from '../value/three-plan-research-report-combined-issuer.js';
import {collectThreePlanCombinedEvidence} from '../value/three-plan-research-report-combined-collector.js';

// Research-only workflow boundary. Never authorize publication or replace
// the independent Ed25519 receipt path. Missing issuer/storage is a HOLD.
export async function collectThreePlanWorkflowCombined({day,env=process.env,root=process.cwd(),loadConfig=loadThreePlanResearchApiConfig,collect=collectThreePlanCombinedEvidence,git=args=>execFileSync('git',['-C',root,...args],{timeout:20000,maxBuffer:1024*1024}).toString().trim()}={}){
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
  const r=await collect({scope:{repoRoot:config.repoRoot,head,day,expectedRepository:config.expectedRepository},root:env.AIML_THREE_PLAN_COMBINED_STORE_ROOT,checkpointRoot:config.root,env,...(issue?{issue}:{})});
  if(r.status==='HOLD'&&r.publicationAuthorized===false)return {...hold('workflow_combined_partial'),head,day,verifiedCount:r.entries.length,pendingCount:r.pending.length,missingPlans:r.missingPlans};
  if(r.status!=='COMBINED_RESEARCH_COLLECTION_VERIFIED'||r.publicationAuthorized!==false||r.independentRemoteObservationVerified!==false)return hold('workflow_combined_unavailable');
  return {status:r.status,head,day,inventorySignature:r.inventorySignature,admissionSha256:r.admissionSha256,count:r.entries.length,independentRemoteObservationVerified:false,publicationAuthorized:false};
 }catch{return hold('workflow_combined_collection_failed');}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const r=await collectThreePlanWorkflowCombined({day:process.argv[2]});
 console.log(JSON.stringify(r));
 if(r.status==='HOLD')console.error('::warning::Three-plan combined research evidence HOLD; legacy publication remains independent');
}
