import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {digest,signature} from './unified-shadow.js';
import {buildThreePlanReceiptInventory,verifyThreePlanReceiptInventory} from './three-plan-research-report-receipt-inventory.js';
import {collectThreePlanExternalReceipts} from './three-plan-research-report-receipt-client.js';
import {verifyThreePlanResearchTrustAdmission} from './three-plan-research-report-trust.js';
function within(parent,child){
 const r=path.relative(parent,child);
 return r===''||(!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep));
}
/** Store exact signed receipt sets outside the repository. Never replace
 * existing evidence. Every read independently replays signature and custody. */
export async function collectOrReuseThreePlanReceipts({scope,config,env=process.env,transport=fetch}){
 if(env.AIML_THREE_PLAN_RECEIPT_COLLECTION_ENABLED!=='1'||env.AIML_THREE_PLAN_RECEIPT_STORE_ENABLED!=='1')return {status:'DISABLED',publicationAuthorized:false};
 const trust=verifyThreePlanResearchTrustAdmission(config,env);
 if(scope.expectedRepository!==config.expectedRepository||scope.repoRoot!==config.repoRoot)throw Error('abc_receipt_store_scope');
 const root=env.AIML_THREE_PLAN_RECEIPT_STORE_ROOT;
 if(typeof root!=='string'||!path.isAbsolute(root)||path.resolve(root)!==root||fs.realpathSync(root)!==root||!fs.statSync(root).isDirectory())throw Error('abc_receipt_store_root');
 for(const r of [config.repoRoot,config.root]){
  const real=fs.realpathSync(r);
  if(within(real,root)||within(root,real))throw Error('abc_receipt_store_overlap');
 }
 const inventory=buildThreePlanReceiptInventory(scope);
 // Inventory signature includes head: do not substitute another history pin.
 const file=path.join(root,inventory.inventorySignature+'-'+trust.authorityKeySha256+'.json');
 const read=()=>{
  const st=fs.lstatSync(file);
  if(!st.isFile()||st.isSymbolicLink()||st.size>8*1024*1024)throw Error('abc_receipt_store_file');
  const bytes=fs.readFileSync(file);
  if(bytes.length>8*1024*1024)throw Error('abc_receipt_store_size');
  const r=JSON.parse(bytes.toString('utf8'));
  if(!r||Object.keys(r).sort().join('|')!=='authorityKeySha256|inventorySignature|receipts|schema'||r.schema!=='ai-matchlab.three-plan-receipt-store.v1'||r.inventorySignature!==inventory.inventorySignature||r.authorityKeySha256!==trust.authorityKeySha256)throw Error('abc_receipt_store_binding');
  const verified=verifyThreePlanReceiptInventory({...scope,authority:config.authority,receipts:r.receipts});
  return {...verified,trust,file,sha256:digest(bytes),storageStatus:'REUSED',publicationAuthorized:false};
 };
 try{return read();}catch(e){if(e.code!=='ENOENT')throw e;}
 // Reuse only independently verified receipts for exact original commit/path/bytes.
 // Per-candidate cache names never depend on the moving day head.
 const key=q=>signature({request:q,authorityKeySha256:trust.authorityKeySha256});
 const candidateFile=q=>path.join(root,'candidate-'+key(q)+'.json');
 const readCandidate=q=>{
  const p=candidateFile(q);let st;
  try{st=fs.lstatSync(p);}catch(e){if(e.code==='ENOENT')return null;throw e;}
  if(!st.isFile()||st.isSymbolicLink()||st.size>65536)throw Error('abc_receipt_candidate_file');
  const bytes=fs.readFileSync(p);
  if(bytes.length>65536)throw Error('abc_receipt_candidate_file');
  const receipt=JSON.parse(bytes.toString('utf8'));
  if(receipt.repoPath!==q.repoPath||receipt.commit!==q.commit||receipt.sha256!==q.sha256)throw Error('abc_receipt_candidate_binding');
  return receipt;
 };
 const priorReceipts=inventory.requests.map(readCandidate).filter(Boolean);
 const verified=await collectThreePlanExternalReceipts({scope,config,env,transport,priorReceipts});
 const receipts=Object.values(verified.groups).flat();
 for(const q of inventory.requests){
  const receipt=receipts.find(r=>r.repoPath===q.repoPath);
  if(!receipt)throw Error('abc_receipt_candidate_missing');
  const p=candidateFile(q),bytes=Buffer.from(JSON.stringify(receipt)+'\\n');
  const tmp=path.join(root,'.candidate-'+randomUUID()+'.tmp'),fd=fs.openSync(tmp,'wx',0o600);
  try{
   try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
   try{fs.linkSync(tmp,p);}catch(e){if(e.code!=='EEXIST')throw e;}
   const actual=readCandidate(q);
   if(signature(actual)!==signature(receipt))throw Error('abc_receipt_candidate_conflict');
  }finally{fs.unlinkSync(tmp);}
 }
 if(verified.status!=='RECEIPTS_VERIFIED'||verified.inventorySignature!==inventory.inventorySignature)throw Error('abc_receipt_store_collection');
 const bytes=Buffer.from(JSON.stringify({schema:'ai-matchlab.three-plan-receipt-store.v1',authorityKeySha256:trust.authorityKeySha256,inventorySignature:inventory.inventorySignature,receipts:Object.values(verified.groups).flat()},null,2)+'\n');
 if(bytes.length>8*1024*1024)throw Error('abc_receipt_store_size');
 const tmp=path.join(root,'.receipt-'+randomUUID()+'.tmp');
 const fd=fs.openSync(tmp,'wx',0o600);
 let installed=false;
 try{
  try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  try{fs.linkSync(tmp,file);installed=true;}catch(e){if(e.code!=='EEXIST')throw e;}
  const result=read();
  if(installed&&result.sha256!==digest(bytes))throw Error('abc_receipt_store_readback');
  return {...result,storageStatus:installed?'CREATED':'REUSED'};
 }finally{fs.unlinkSync(tmp);}
}
