import {execFileSync} from 'node:child_process';
import {digest,signature} from './unified-shadow.js';
import {verifyMarketSelectedPlanATimeEvidence} from './market-selected-plan-a-time-evidence.js';
import {readAcceptedMarketSelectedPlanADay} from './market-selected-plan-a-checkpoint-store.js';

/** Strict read boundary. Existing research journal remains unchanged.
 * Every candidate, including zero-pick observations, requires signed evidence.
 * Pins and receipts must come from an independently authorized caller. */
export function verifyMarketSelectedPlanATimeCheckpoint({root,repoRoot,day,expectedSignature,expectedRepository,authority,receipts}){
 const held=reason=>({status:'HOLD',date:day,reason,publicationAuthorized:false,performanceCertified:false});
 try{
  if(!authority||!Array.isArray(receipts))return held('independent_time_evidence_required');
  const {checkpoint,journal}=readAcceptedMarketSelectedPlanADay({root,repoRoot,day,expectedSignature});
  const head=checkpoint.head,prefix='data/market-selected-plan-a-candidates/'+day+'/';
  const git=(...args)=>execFileSync('git',['-C',repoRoot,...args],{maxBuffer:64*1024*1024});
  const paths=git('ls-tree','-r','--name-only','-z',head,'--',prefix).toString().split('\0').filter(Boolean).sort();
  if(!paths.length||paths.length!==journal.records.length||receipts.length!==paths.length)return held('time_evidence_coverage_mismatch');
  const byPath=new Map();
  for(const receipt of receipts){
   if(!receipt||typeof receipt.repoPath!=='string'||byPath.has(receipt.repoPath)||!paths.includes(receipt.repoPath))return held('time_evidence_receipt_scope_invalid');
   byPath.set(receipt.repoPath,receipt);
  }
  const proofs=[];
  for(const repoPath of paths){
   const receipt=byPath.get(repoPath);
   if(!receipt)return held('time_evidence_missing');
   const expectedSha256=digest(git('show',head+':'+repoPath));
   const proof=verifyMarketSelectedPlanATimeEvidence({repoRoot,head,repoPath,expectedSha256,receipt,authority,expectedRepository});
   if(!journal.records.some(r=>r.observationSignature===proof.custody.observationSignature))return held('time_evidence_journal_binding_invalid');
   proofs.push({repoPath,sha256:expectedSha256,commit:proof.custody.commit,committedAt:proof.custody.committedAt,observedAt:proof.observedAt,receiptSignature:proof.receiptSignature});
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
  const body={schema:'ai-matchlab.market-selected-plan-a-time-checkpoint.v1',status:'PINNED_TIME_EVIDENCE_REPLAYED',date:day,head,checkpointSignature:checkpoint.checkpointSignature,journalSignature:journal.reportSignature,authorityKeySha256:authority.expectedKeySha256,repository:expectedRepository,proofs,publicationAuthorized:false,performanceCertified:false};
  return {...body,evidenceSignature:signature(body)};
 }catch(error){return held(String(error?.message||error));}
}
