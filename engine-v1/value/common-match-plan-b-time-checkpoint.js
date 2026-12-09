import {execFileSync} from 'node:child_process';
import {digest,signature} from './unified-shadow.js';
import {verifyCommonMatchPlanBTimeEvidence} from './common-match-plan-b-time-evidence.js';
import {verifyMarketSelectedPlanATimeEvidence} from './market-selected-plan-a-time-evidence.js';
import {readAcceptedCommonMatchPlanBDay} from './common-match-plan-b-checkpoint-store.js';

/** Strict read boundary. Existing research journal remains unchanged.
 * Every candidate, including zero-pick observations, requires signed evidence.
 * Pins and receipts must come from an independently authorized caller. */
export function verifyCommonMatchPlanBTimeCheckpoint({root,repoRoot,day,expectedSignature,expectedRepository,authority,receipts,sharedReceipts}){
 const held=reason=>({status:'HOLD',date:day,reason,publicationAuthorized:false,performanceCertified:false});
 try{
  if(!authority||!Array.isArray(receipts)||!Array.isArray(sharedReceipts))return held('independent_time_evidence_required');
  const {checkpoint,journal}=readAcceptedCommonMatchPlanBDay({root,repoRoot,day,expectedSignature});
  const head=checkpoint.head,prefix='data/common-match-plan-b-candidates/'+day+'/';
  const git=(...args)=>execFileSync('git',['-C',repoRoot,...args],{maxBuffer:64*1024*1024});
  const paths=git('ls-tree','-r','--name-only','-z',head,'--',prefix).toString().split('\0').filter(Boolean).sort();
  if(!paths.length||paths.length!==journal.records.length||receipts.length!==paths.length)return held('time_evidence_coverage_mismatch');
  const byPath=new Map();
  for(const receipt of receipts){
   if(!receipt||typeof receipt.repoPath!=='string'||byPath.has(receipt.repoPath)||!paths.includes(receipt.repoPath))return held('time_evidence_receipt_scope_invalid');
   byPath.set(receipt.repoPath,receipt);
  }
  const sharedPaths=new Set(journal.records.map(r=>r.sharedCaptureCustody.repoPath));
  if(sharedReceipts.length!==sharedPaths.size||new Set(sharedReceipts.map(r=>r?.repoPath)).size!==sharedPaths.size||sharedReceipts.some(r=>!sharedPaths.has(r?.repoPath)))return held('shared_time_evidence_coverage_mismatch');
  const sharedByPath=new Map(sharedReceipts.map(r=>[r.repoPath,r]));
  const proofs=[];
  for(const repoPath of paths){
   const receipt=byPath.get(repoPath);
   if(!receipt)return held('time_evidence_missing');
   const expectedSha256=digest(git('show',head+':'+repoPath));
   const proof=verifyCommonMatchPlanBTimeEvidence({repoRoot,head,repoPath,expectedSha256,receipt,authority,expectedRepository});
   const record=journal.records.find(r=>r.observationSignature===proof.custody.observationSignature);
   if(!record||record.custody.repoPath!==repoPath||record.custody.commit!==proof.custody.commit)return held('time_evidence_journal_binding_invalid');
   const a=record.sharedCaptureCustody;
   const shared=verifyMarketSelectedPlanATimeEvidence({repoRoot,head,repoPath:a.repoPath,expectedSha256:a.sha256,receipt:sharedByPath.get(a.repoPath),authority,expectedRepository});
   if(shared.custody.commit!==a.commit||Date.parse(shared.observedAt)>Date.parse(proof.observedAt))return held('shared_time_evidence_order_conflict');
   proofs.push({repoPath,sha256:expectedSha256,commit:proof.custody.commit,committedAt:proof.custody.committedAt,observedAt:proof.observedAt,receiptSignature:proof.receiptSignature,sharedReceiptSignature:shared.receiptSignature,sharedObservedAt:shared.observedAt,sharedRepoPath:a.repoPath});
  }
  // Existing journal orders by commit time. Reject contradictory or tied
  // independent times across different commit times instead of changing picks.
  const ordered=[...proofs].sort((a,b)=>Date.parse(a.observedAt)-Date.parse(b.observedAt));
  let previous=null;
  for(const p of ordered){
   const at=Date.parse(p.observedAt),ct=Date.parse(p.committedAt);
   if(previous&&(ct<previous.ct||(at===previous.at&&ct!==previous.ct)))return held('time_evidence_order_conflict');
   previous={at,ct};
  }
  const body={schema:'ai-matchlab.common-match-plan-b-time-checkpoint.v1',status:'PINNED_TIME_EVIDENCE_REPLAYED',date:day,head,checkpointSignature:checkpoint.checkpointSignature,journalSignature:journal.reportSignature,authorityKeySha256:authority.expectedKeySha256,repository:expectedRepository,proofs,publicationAuthorized:false,performanceCertified:false};
  return {...body,evidenceSignature:signature(body)};
 }catch(error){return held(String(error?.message||error));}
}
