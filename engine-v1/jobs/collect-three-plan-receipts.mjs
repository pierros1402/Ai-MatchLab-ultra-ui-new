import path from 'node:path';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {loadThreePlanResearchApiConfig} from '../api/three-plan-research.js';
import {collectOrReuseThreePlanReceipts} from '../value/three-plan-research-report-receipt-store.js';

/** Collection hook after candidate-only remote checkpoints. No Git writes.
 * A research HOLD cannot authorize or modify the legacy production pipeline. */
export async function collectThreePlanWorkflowReceipts({day,env=process.env,root=process.cwd(),loadConfig=loadThreePlanResearchApiConfig,collect=collectOrReuseThreePlanReceipts,git=(args)=>execFileSync('git',['-C',root,...args],{maxBuffer:1024*1024}).toString().trim()}={}){
 const hold=reason=>({status:'HOLD',reason,publicationAuthorized:false});
 if(env.AIML_THREE_PLAN_WORKFLOW_RECEIPTS_ENABLED!=='1')return {status:'DISABLED',publicationAuthorized:false};
 if(env.GITHUB_ACTIONS!=='true'||env.GITHUB_REF_NAME!=='main'||env.GITHUB_REPOSITORY!=='pierros1402/Ai-MatchLab-ultra-ui-new')return hold('workflow_scope');
 if(['AIML_MARKET_SELECTED_PLAN_A_ENABLED','AIML_COMMON_MATCH_PLAN_B_CHECKPOINT_ENABLED','AIML_SHADOW_PLAN_C_CHECKPOINT_ENABLED','AIML_THREE_PLAN_RECEIPT_COLLECTION_ENABLED','AIML_THREE_PLAN_RECEIPT_STORE_ENABLED'].some(k=>env[k]!=='1'))return hold('workflow_authority_incomplete');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day||'')||!Number.isFinite(Date.parse(day+'T00:00:00Z'))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day)return hold('workflow_day_invalid');
 try{
  const config=loadConfig(env);
  if(fs.realpathSync(config.repoRoot)!==fs.realpathSync(root)||config.expectedRepository!==env.GITHUB_REPOSITORY)return hold('workflow_config_scope');
  const head=git(['rev-parse','HEAD']);
  if(!/^[a-f0-9]{40}$/.test(head)||git(['ls-remote','--refs','origin','refs/heads/main']).split(/\s+/)[0]!==head)return hold('workflow_remote_head_unconfirmed');
  const r=await collect({scope:{repoRoot:config.repoRoot,head,day,expectedRepository:config.expectedRepository},config,env});
  if(r.status!=='RECEIPTS_VERIFIED'||r.publicationAuthorized!==false)return hold('workflow_receipts_unavailable');
  return {status:r.status,head,day,inventorySignature:r.inventorySignature,storageStatus:r.storageStatus,sha256:r.sha256,publicationAuthorized:false};
 }catch{return hold('workflow_receipt_collection_failed');}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const r=await collectThreePlanWorkflowReceipts({day:process.argv[2]});
 console.log(JSON.stringify(r));
 if(r.status==='HOLD')console.error('::warning::Three-plan research receipt collection HOLD; legacy publication remains independent');
}
