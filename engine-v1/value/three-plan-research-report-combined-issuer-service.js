import {admitThreePlanIssuerRequest} from './three-plan-research-report-combined-issuer-admission.js';
import {loadThreePlanCombinedTrust} from './three-plan-research-report-combined-trust.js';
import fs from 'node:fs';
import path from 'node:path';
import {readThreePlanCombinedEvidence,storeThreePlanCombinedEvidence,combinedEvidenceStorageKey} from './three-plan-research-report-combined-store.js';

// Server-side composition. The signing backend must be installed separately.
// Never return raw proof bytes until the complete verifier has accepted them.
export function createThreePlanCombinedIssuerService({repoRoot,checkpointRoot,root,expectedRepository,env=process.env,issue,reconcile,git,now}={}){
 let busy=false;
 return async body=>{
  if(env.AIML_THREE_PLAN_COMBINED_ISSUER_SERVER_ENABLED!=='1')return {status:503,body:{status:'DISABLED',publicationAuthorized:false}};
  if(busy)return {status:429,body:{status:'HOLD',publicationAuthorized:false}};
  busy=true;
  try{
   if(env.AIML_THREE_PLAN_COMBINED_STORE_ENABLED!=='1')throw Error('abc_issuer_service_storage_disabled');
   const trust=loadThreePlanCombinedTrust({expectedRepository,env});
   const admitted=admitThreePlanIssuerRequest({body,repoRoot,expectedRepository,maximumAccuracyMs:trust.maximumAccuracyMs,env,git,now,requireProspective:false});
   if(admitted.status!=='ISSUER_PREFLIGHT_ONLY'||admitted.publicationAuthorized!==false)throw Error('abc_issuer_service_admission');
   const request=JSON.parse(body.toString('utf8')).request;
   const args={repoRoot,head:admitted.head,request,expectedRepository,trust,root,checkpointRoot};
   let saved;
   try{saved=readThreePlanCombinedEvidence(args);}
   catch(e){
    if(e.code!=='ENOENT')throw e;
    const intent=path.join(root,combinedEvidenceStorageKey(request,trust)+'.intent');
    const intentBytes=Buffer.from(JSON.stringify({schema:'ai-matchlab.combined-issuance-intent.v1',subjectSha256:admitted.subjectSha256})+'\n');
    const operation={request,subject:admitted.subject,subjectBytes:admitted.subjectBytes,operationId:combinedEvidenceStorageKey(request,trust)};
    let existing=false;
    try{
     const fd=fs.openSync(intent,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
     try{const st=fs.fstatSync(fd);if(!st.isFile()||st.size!==intentBytes.length||!fs.readFileSync(fd).equals(intentBytes))throw Error('abc_issuer_intent_binding');existing=true;}finally{fs.closeSync(fd);}
    }catch(error){if(error.code!=='ENOENT')throw error;}
    let proof;
    if(existing){
     // Lookup only: never retry a signing side effect on ambiguous custody.
     if(typeof reconcile!=='function')throw Error('abc_issuer_reconciliation_required');
     proof=await reconcile(operation);
     if(!proof)throw Error('abc_issuer_reconciliation_pending');
    }else{
     if(typeof issue!=='function')throw Error('abc_issuer_backend_required');
     const prospective=admitThreePlanIssuerRequest({body,repoRoot,expectedRepository,maximumAccuracyMs:trust.maximumAccuracyMs,env,git,now});
     if(prospective.head!==admitted.head)throw Error('abc_issuer_service_drift');
     const fd=fs.openSync(intent,'wx',0o600);
     try{fs.writeFileSync(fd,intentBytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
     const dir=fs.openSync(root,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY);
     try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}
     proof=await issue(operation);
    }
    if(!proof||Object.keys(proof).sort().join('|')!=='bundleBytes|requestBytes|responseBytes'||!Buffer.isBuffer(proof.bundleBytes)||!Buffer.isBuffer(proof.requestBytes)||!Buffer.isBuffer(proof.responseBytes))throw Error('abc_issuer_service_proof');
    // Historical recovery is allowed only for already signed proof bytes;
    // the actual signed time window is always checked by the store verifier.
    const rechecked=admitThreePlanIssuerRequest({body,repoRoot,expectedRepository,maximumAccuracyMs:trust.maximumAccuracyMs,env,git,now,requireProspective:false});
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
