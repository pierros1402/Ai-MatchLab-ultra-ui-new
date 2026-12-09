import {admitThreePlanIssuerRequest} from './three-plan-research-report-combined-issuer-admission.js';
import {loadThreePlanCombinedTrust} from './three-plan-research-report-combined-trust.js';
import fs from 'node:fs';
import path from 'node:path';
import {readThreePlanCombinedEvidence,storeThreePlanCombinedEvidence,combinedEvidenceStorageKey} from './three-plan-research-report-combined-store.js';

// Server-side composition. The signing backend must be installed separately.
// Never return raw proof bytes until the complete verifier has accepted them.
export function createThreePlanCombinedIssuerService({repoRoot,checkpointRoot,root,expectedRepository,env=process.env,issue,git,now}={}){
 let busy=false;
 return async body=>{
  if(env.AIML_THREE_PLAN_COMBINED_ISSUER_SERVER_ENABLED!=='1')return {status:503,body:{status:'DISABLED',publicationAuthorized:false}};
  if(busy)return {status:429,body:{status:'HOLD',publicationAuthorized:false}};
  busy=true;
  try{
   if(env.AIML_THREE_PLAN_COMBINED_STORE_ENABLED!=='1')throw Error('abc_issuer_service_storage_disabled');
   const trust=loadThreePlanCombinedTrust({expectedRepository,env});
   const admitted=admitThreePlanIssuerRequest({body,repoRoot,expectedRepository,maximumAccuracyMs:trust.maximumAccuracyMs,env,git,now});
   if(admitted.status!=='ISSUER_PREFLIGHT_ONLY'||admitted.publicationAuthorized!==false)throw Error('abc_issuer_service_admission');
   const request=JSON.parse(body.toString('utf8')).request;
   const args={repoRoot,head:admitted.head,request,expectedRepository,trust,root,checkpointRoot};
   let saved;
   try{saved=readThreePlanCombinedEvidence(args);}
   catch(e){
    if(e.code!=='ENOENT'||typeof issue!=='function')throw e;
    // A durable intent precedes any external side effect. A missing proof with
    // existing intent is ambiguous, not permission to issue again.
    const intent=path.join(root,combinedEvidenceStorageKey(request,trust)+'.intent');
    const fd=fs.openSync(intent,'wx',0o600);
    try{fs.writeFileSync(fd,JSON.stringify({schema:'ai-matchlab.combined-issuance-intent.v1',subjectSha256:admitted.subjectSha256})+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    const dir=fs.openSync(root,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY);
    try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}
    const proof=await issue({request,subject:admitted.subject,subjectBytes:admitted.subjectBytes});
    if(!proof||Object.keys(proof).sort().join('|')!=='bundleBytes|requestBytes|responseBytes'||!Buffer.isBuffer(proof.bundleBytes)||!Buffer.isBuffer(proof.requestBytes)||!Buffer.isBuffer(proof.responseBytes))throw Error('abc_issuer_service_proof');
    // Recheck the remote head and timing after issuance, before persistence.
    const rechecked=admitThreePlanIssuerRequest({body,repoRoot,expectedRepository,maximumAccuracyMs:trust.maximumAccuracyMs,env,git,now});
    if(rechecked.head!==admitted.head||rechecked.subjectSha256!==admitted.subjectSha256)throw Error('abc_issuer_service_drift');
    saved=storeThreePlanCombinedEvidence({...args,...proof,env});
   }
   if(saved.status!=='COMBINED_RESEARCH_EVIDENCE_VERIFIED'||saved.publicationAuthorized!==false||saved.independentRemoteObservationVerified!==false)throw Error('abc_issuer_service_verdict');
   // The store returns verified metadata; obtain its exact verified proof bytes
   // through the store's dedicated readback contract, never from request data.
   const proof=saved.proof;
   if(!proof)throw Error('abc_issuer_service_readback');
   return {status:200,body:{schema:'ai-matchlab.three-plan-combined-issuer-response.v1',subjectSha256:admitted.subjectSha256,bundle:proof.bundleBytes.toString('base64'),query:proof.requestBytes.toString('base64'),response:proof.responseBytes.toString('base64')}};
  }catch{return {status:409,body:{status:'HOLD',publicationAuthorized:false}};}
  finally{busy=false;}
 };
}
