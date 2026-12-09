import {buildThreePlanReceiptInventory} from './three-plan-research-report-receipt-inventory.js';
import {buildThreePlanTimestampSubject} from './three-plan-research-report-timestamp-subject.js';
import {loadThreePlanCombinedTrust} from './three-plan-research-report-combined-trust.js';
import {storeThreePlanCombinedEvidence,readThreePlanCombinedEvidence} from './three-plan-research-report-combined-store.js';

// Collection orchestrator. Issuance is a separate capability: only exact raw
// proof bytes are accepted from the issuer, never an issuer verdict.
export async function collectThreePlanCombinedEvidence({scope,root,checkpointRoot,env=process.env,issue}={}){
 if(env.AIML_THREE_PLAN_COMBINED_COLLECTION_ENABLED!=='1'||env.AIML_THREE_PLAN_COMBINED_STORE_ENABLED!=='1')return {status:'DISABLED',publicationAuthorized:false};
 const trust=loadThreePlanCombinedTrust({expectedRepository:scope.expectedRepository,env});
 const inventory=buildThreePlanReceiptInventory({...scope,allowIncomplete:true});
 const entries=[],pending=[];
 for(const request of inventory.requests){
  try{
  const args={...scope,root,checkpointRoot,request,trust};
  let saved;
  try{saved=readThreePlanCombinedEvidence(args);}
  catch(e){
   if(e.code!=='ENOENT')throw e;
   if(typeof issue!=='function')throw Error('abc_combined_issuer_required');
   const subject=buildThreePlanTimestampSubject({...scope,request});
   const proof=await issue({request,subject,subjectBytes:Buffer.from(JSON.stringify(subject)+'\n')});
   if(!proof||Object.keys(proof).sort().join('|')!=='bundleBytes|requestBytes|responseBytes'||!Buffer.isBuffer(proof.bundleBytes)||!Buffer.isBuffer(proof.requestBytes)||!Buffer.isBuffer(proof.responseBytes))throw Error('abc_combined_issuer_response');
   saved=storeThreePlanCombinedEvidence({...args,...proof,env});
  }
  if(saved.status!=='COMBINED_RESEARCH_EVIDENCE_VERIFIED'||saved.publicationAuthorized!==false||saved.independentRemoteObservationVerified!==false)throw Error('abc_combined_collection_verdict');
  entries.push({repoPath:request.repoPath,commit:request.commit,sha256:request.sha256,storageSha256:saved.sha256,storageStatus:saved.storageStatus,subjectSignature:saved.subjectSignature});
  }catch{pending.push({repoPath:request.repoPath,commit:request.commit,sha256:request.sha256,status:'HOLD'});}
 }
 return {status:pending.length||inventory.missingPlans.length?'HOLD':'COMBINED_RESEARCH_COLLECTION_VERIFIED',pending,missingPlans:inventory.missingPlans,inventorySignature:inventory.inventorySignature,admissionSha256:trust.admissionSha256,entries,independentRemoteObservationVerified:false,publicationAuthorized:false};
}
