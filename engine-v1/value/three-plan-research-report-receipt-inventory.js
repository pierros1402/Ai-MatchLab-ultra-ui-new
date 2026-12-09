import {execFileSync} from 'node:child_process';
import {digest,signature} from './unified-shadow.js';
import {verifyMarketSelectedPlanAGitCustody} from './market-selected-plan-a-git-custody.js';
import {verifyCommonMatchPlanBGitCustody} from './common-match-plan-b-git-custody.js';
import {verifyShadowPlanCGitCustody} from './shadow-plan-c-git-custody.js';
import {verifyMarketSelectedPlanATimeEvidence} from './market-selected-plan-a-time-evidence.js';
import {verifyCommonMatchPlanBTimeEvidence} from './common-match-plan-b-time-evidence.js';
import {verifyShadowPlanCTimeEvidence} from './shadow-plan-c-time-evidence.js';
const kinds=['market-selected-plan-a','common-match-plan-b','shadow-plan-c'];
const custody=[verifyMarketSelectedPlanAGitCustody,verifyCommonMatchPlanBGitCustody,verifyShadowPlanCGitCustody];
const verify=[verifyMarketSelectedPlanATimeEvidence,verifyCommonMatchPlanBTimeEvidence,verifyShadowPlanCTimeEvidence];
/** Exact committed receipt request inventory. No signature creation, no network,
 * no timestamps claimed, no worktree input. Issuer must observe remote custody
 * independently; this request is not evidence of observation. */
export function buildThreePlanReceiptInventory({repoRoot,head,day,expectedRepository,allowIncomplete=false}){
 if(!/^[a-f0-9]{40}$/.test(head||'')||!/^\d{4}-\d{2}-\d{2}$/.test(day||'')||!Number.isFinite(Date.parse(day+'T00:00:00Z'))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day||! /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(expectedRepository||''))throw Error('abc_receipt_inventory_scope');
 const git=(...args)=>execFileSync('git',['-C',repoRoot,...args],{maxBuffer:64*1024*1024});
 if(git('rev-parse','--is-shallow-repository').toString().trim()!=='false'||git('rev-parse',head+'^{commit}').toString().trim()!==head)throw Error('abc_receipt_inventory_history');
 const requests=[],missingPlans=[];
 for(const [i,kind] of kinds.entries()){
  const paths=git('ls-tree','-r','--name-only','-z',head,'--','data/'+kind+'-candidates/'+day+'/').toString().split('\0').filter(Boolean).sort();
  if(!paths.length){if(!allowIncomplete)throw Error('abc_receipt_inventory_plan_missing');missingPlans.push(['A','B','C'][i]);}
  for(const repoPath of paths){
   if(requests.length>=4096)throw Error('abc_receipt_inventory_limit');
   const expectedSha256=digest(git('show',head+':'+repoPath));
   const proof=custody[i]({repoRoot,head,repoPath,expectedSha256});
   requests.push({schema:'ai-matchlab.'+kind+'-time-evidence.v1',repository:expectedRepository,commit:proof.commit,repoPath,sha256:expectedSha256});
  }
 }
 const body={schema:'ai-matchlab.three-plan-receipt-inventory.v1',head,day,repository:expectedRepository,requests,...(allowIncomplete?{missingPlans}:{}),publicationAuthorized:false};
 return {...body,inventorySignature:signature(body)};
}
/** Rebuild exact inventory and accept only complete, externally signed receipts.
 * Returns receipts grouped by plan, not checkpoint anchors or release authority. */
export function verifyThreePlanReceiptInventory({repoRoot,head,day,expectedRepository,authority,receipts,partial=false}){
 const inventory=buildThreePlanReceiptInventory({repoRoot,head,day,expectedRepository});
 if(!Array.isArray(receipts)||(partial?receipts.length>inventory.requests.length:receipts.length!==inventory.requests.length)||new Set(receipts.map(r=>r?.repoPath)).size!==receipts.length)throw Error('abc_receipt_inventory_coverage');
 if(receipts.some(r=>!inventory.requests.some(q=>q.repoPath===r?.repoPath)))throw Error('abc_receipt_inventory_scope');
 const byPath=new Map(receipts.map(r=>[r.repoPath,r])),groups={A:[],B:[],C:[]};
 for(const request of inventory.requests){
  const i=kinds.findIndex(k=>request.schema==='ai-matchlab.'+k+'-time-evidence.v1'),receipt=byPath.get(request.repoPath);
  if(!receipt){if(partial)continue;throw Error('abc_receipt_inventory_missing');}
  verify[i]({repoRoot,head,repoPath:request.repoPath,expectedSha256:request.sha256,receipt,authority,expectedRepository});
  groups[['A','B','C'][i]].push(receipt);
 }
 return {status:partial?'PARTIAL_RECEIPTS_VERIFIED':'RECEIPTS_VERIFIED',inventorySignature:inventory.inventorySignature,groups,independentTrustedTimestamp:false,publicationAuthorized:false};
}
