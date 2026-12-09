import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {digest,signature} from './unified-shadow.js';
import {verifyThreePlanCombinedEvidence} from './three-plan-research-report-combined-evidence.js';
const within=(a,b)=>{const r=path.relative(a,b);return r===''||(!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep));};
const limit=4*1024*1024;
function scopeRoot(root,repoRoot,checkpointRoot){
 if(typeof root!=='string'||!path.isAbsolute(root)||path.resolve(root)!==root||fs.realpathSync(root)!==root||!fs.statSync(root).isDirectory())throw Error('abc_combined_store_root');
 for(const p of [repoRoot,checkpointRoot]){
  const real=fs.realpathSync(p);
  if(within(real,root)||within(root,real))throw Error('abc_combined_store_overlap');
 }
 return root;
}
function syncDirectory(root){const fd=fs.openSync(root,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY);try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
export function combinedEvidenceStorageKey(request,trust){
 return signature({request,trust:{repository:trust.repository,workflow:trust.workflow,sourceCommit:trust.sourceCommit,caSha256:trust.caSha256,policyOid:trust.policyOid,maximumAccuracyMs:trust.maximumAccuracyMs}});
}
function decode(s,max){
 if(typeof s!=='string'||s.length>Math.ceil(max/3)*4)throw Error('abc_combined_store_encoding');
 const b=Buffer.from(s,'base64');
 if(!b.length||b.length>max||b.toString('base64')!==s)throw Error('abc_combined_store_encoding');
 return b;
}
// Exact original candidate and trust namespace; no moving-head cache identity.
// Store raw proof bytes, never accept a cached successful verdict.
export function readThreePlanCombinedEvidence({root,checkpointRoot,repoRoot,head,request,expectedRepository,trust}){
 scopeRoot(root,repoRoot,checkpointRoot);
 const key=combinedEvidenceStorageKey(request,trust),file=path.join(root,key+'.json');
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 let bytes;
 try{const st=fs.fstatSync(fd);if(!st.isFile()||st.size>limit)throw Error('abc_combined_store_file');bytes=fs.readFileSync(fd);if(bytes.length>limit)throw Error('abc_combined_store_file');}finally{fs.closeSync(fd);}
 const data=JSON.parse(bytes.toString('utf8'));
 if(!data||Object.keys(data).sort().join('|')!=='bundle|key|query|response|schema'||data.schema!=='ai-matchlab.three-plan-combined-store.v1'||data.key!==key)throw Error('abc_combined_store_binding');
 const proof={bundleBytes:decode(data.bundle,2*1024*1024),requestBytes:decode(data.query,8192),responseBytes:decode(data.response,128*1024)};
 const result=verifyThreePlanCombinedEvidence({repoRoot,head,request,expectedRepository,trust,...proof});
 return {...result,storageStatus:'REUSED',file,sha256:digest(bytes),proof};
}
export function storeThreePlanCombinedEvidence({env=process.env,root,checkpointRoot,repoRoot,head,request,expectedRepository,trust,bundleBytes,requestBytes,responseBytes}){
 if(env.AIML_THREE_PLAN_COMBINED_STORE_ENABLED!=='1')return {status:'DISABLED',publicationAuthorized:false};
 scopeRoot(root,repoRoot,checkpointRoot);
 verifyThreePlanCombinedEvidence({repoRoot,head,request,expectedRepository,trust,bundleBytes,requestBytes,responseBytes});
 const key=combinedEvidenceStorageKey(request,trust),file=path.join(root,key+'.json');
 const bytes=Buffer.from(JSON.stringify({schema:'ai-matchlab.three-plan-combined-store.v1',key,bundle:bundleBytes.toString('base64'),query:requestBytes.toString('base64'),response:responseBytes.toString('base64')})+'\n');
 if(bytes.length>limit)throw Error('abc_combined_store_size');
 const tmp=path.join(root,'.combined-'+randomUUID()+'.tmp'),fd=fs.openSync(tmp,'wx',0o600);
 let installed=false;
 try{
  try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  try{fs.linkSync(tmp,file);installed=true;}catch(e){if(e.code!=='EEXIST')throw e;}
  syncDirectory(root);
  const result=readThreePlanCombinedEvidence({root,checkpointRoot,repoRoot,head,request,expectedRepository,trust});
  if(result.sha256!==digest(bytes))throw Error('abc_combined_store_conflict');
  return {...result,storageStatus:installed?'CREATED':'REUSED'};
 }finally{fs.unlinkSync(tmp);syncDirectory(root);}
}
