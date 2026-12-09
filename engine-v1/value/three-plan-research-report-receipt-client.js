import {buildThreePlanReceiptInventory,verifyThreePlanReceiptInventory} from './three-plan-research-report-receipt-inventory.js';
import {verifyThreePlanResearchTrustAdmission} from './three-plan-research-report-trust.js';
/** Transport only: the independent issuer must verify remote custody itself.
 * Never sign locally, submit private keys, follow redirects or accept unsigned
 * responses. A transport success is not a release grant. */
export async function collectThreePlanExternalReceipts({scope,config,env=process.env,transport=fetch,priorReceipts=[]}){
 if(env.AIML_THREE_PLAN_RECEIPT_COLLECTION_ENABLED!=='1')return {status:'DISABLED',publicationAuthorized:false};
 const trust=verifyThreePlanResearchTrustAdmission(config,env);
 if(scope.expectedRepository!==config.expectedRepository||scope.repoRoot!==config.repoRoot)throw Error('abc_receipt_client_scope');
 const url=new URL(env.AIML_THREE_PLAN_RECEIPT_ISSUER_URL||'');
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.port)throw Error('abc_receipt_client_url');
 const inventory=buildThreePlanReceiptInventory(scope);
 const prior=verifyThreePlanReceiptInventory({...scope,authority:config.authority,receipts:priorReceipts,partial:true});
 const cached=Object.values(prior.groups).flat();
 const known=new Set(cached.map(r=>r.repoPath));
 const missing=inventory.requests.filter(r=>!known.has(r.repoPath));
 if(!missing.length)return {...verifyThreePlanReceiptInventory({...scope,authority:config.authority,receipts:cached}),trust,publicationAuthorized:false};
 const body=JSON.stringify(cached.length?{...inventory,requestedPaths:missing.map(r=>r.repoPath)}:inventory);
 if(Buffer.byteLength(body)>2*1024*1024)throw Error('abc_receipt_client_request_limit');
 const signal=AbortSignal.timeout(20000);
 const response=await transport(url.href,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','Accept':'application/json'},body,signal});
 if(!response.ok||response.redirected||!/^application\/json(?:;|$)/i.test(response.headers.get('content-type')||''))throw Error('abc_receipt_client_response');
 const reader=response.body?.getReader();
 if(!reader)throw Error('abc_receipt_client_body');
 const chunks=[];let size=0;
 try{
  for(;;){
   const {done,value}=await reader.read();if(done)break;
   size+=value.byteLength;if(size>8*1024*1024)throw Error('abc_receipt_client_response_limit');
   chunks.push(Buffer.from(value));
  }
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 const r=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 if(!r||Object.keys(r).sort().join('|')!=='inventorySignature|receipts|schema'||r.schema!=='ai-matchlab.three-plan-receipt-response.v1'||r.inventorySignature!==inventory.inventorySignature)throw Error('abc_receipt_client_binding');
 if(!Array.isArray(r.receipts)||r.receipts.length!==missing.length||r.receipts.some(x=>!missing.some(q=>q.repoPath===x?.repoPath)))throw Error('abc_receipt_inventory_coverage');
 const verified=verifyThreePlanReceiptInventory({...scope,authority:config.authority,receipts:[...cached,...r.receipts]});
 return {...verified,trust,publicationAuthorized:false};
}
