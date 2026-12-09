import {digest} from './unified-shadow.js';
// Separate signing provider contract: POST starts one idempotent operation,
// GET only retrieves its existing result. No automatic POST retries.
export function createThreePlanCombinedBackend({env=process.env,transport=fetch}={}){
 if(env.AIML_THREE_PLAN_COMBINED_BACKEND_ENABLED!=='1')return undefined;
 const base=new URL(env.AIML_THREE_PLAN_COMBINED_BACKEND_URL||'');
 const token=env.AIML_THREE_PLAN_COMBINED_BACKEND_TOKEN;
 if(base.protocol!=='https:'||base.username||base.password||base.search||base.hash||base.port||!base.pathname.endsWith('/')||! /^[A-Za-z0-9_-]{43,128}$/.test(token||''))throw Error('abc_backend_config');
 const decode=(v,max)=>{
  if(typeof v!=='string'||v.length>Math.ceil(max/3)*4)throw Error('abc_backend_encoding');
  const bytes=Buffer.from(v,'base64');
  if(!bytes.length||bytes.length>max||bytes.toString('base64')!==v)throw Error('abc_backend_encoding');
  return bytes;
 };
 const call=async(op,lookup)=>{
  const {operationId,request,subject,subjectBytes}=op;
  if(!/^[a-f0-9]{64}$/.test(operationId||'')||!Buffer.isBuffer(subjectBytes)||subjectBytes.length>2*1024*1024||!subjectBytes.equals(Buffer.from(JSON.stringify(subject)+'\n'))||subject?.sha256!==request?.sha256||subject?.commit!==request?.commit||subject?.repoPath!==request?.repoPath||subject?.repository!==request?.repository)throw Error('abc_backend_operation');
  const subjectSha256=digest(subjectBytes);
  const url=new URL(operationId,base);
  const body=JSON.stringify({schema:'ai-matchlab.combined-backend-operation.v1',operationId,request,subject,subjectSha256,publicationAuthorized:false});
  if(Buffer.byteLength(body)>2*1024*1024)throw Error('abc_backend_request_size');
  const response=await transport(url.href,{method:lookup?'GET':'POST',redirect:'error',headers:{Authorization:'Bearer '+token,Accept:'application/json',...(!lookup?{'Content-Type':'application/json','Idempotency-Key':operationId}:{})},...(!lookup?{body}:{}),signal:AbortSignal.timeout(45000)});
  if(response.redirected)throw Error('abc_backend_redirect');
  if(lookup&&[404,202].includes(response.status)){await response.body?.cancel();return null;}
  if(!response.ok||!/^application\/json(?:;|$)/i.test(response.headers.get('content-type')||''))throw Error('abc_backend_response');
  const reader=response.body?.getReader();
  if(!reader)throw Error('abc_backend_body');
  const chunks=[];let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4*1024*1024)throw Error('abc_backend_response_size');chunks.push(Buffer.from(value));}}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  const r=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(!r||Object.keys(r).sort().join('|')!=='bundle|operationId|query|response|schema|subjectSha256'||r.schema!=='ai-matchlab.combined-backend-proof.v1'||r.operationId!==operationId||r.subjectSha256!==subjectSha256)throw Error('abc_backend_binding');
  return {bundleBytes:decode(r.bundle,2*1024*1024),requestBytes:decode(r.query,8192),responseBytes:decode(r.response,128*1024)};
 };
 return {issue:op=>call(op,false),reconcile:op=>call(op,true)};
}
