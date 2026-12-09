import {digest} from './unified-shadow.js';
// Transport only. Remote issuer must perform its own custody verification.
// Returned proof bytes are untrusted until the collector replays both signatures.
export function createThreePlanCombinedIssuer({env=process.env,transport=fetch}={}){
 if(env.AIML_THREE_PLAN_COMBINED_ISSUER_ENABLED!=='1')return undefined;
 const url=new URL(env.AIML_THREE_PLAN_COMBINED_ISSUER_URL||'');
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.port)throw Error('abc_combined_issuer_url');
 const token=env.AIML_THREE_PLAN_COMBINED_ISSUER_TOKEN;
 if(token!==undefined&&token!==''&&! /^[A-Za-z0-9_-]{43,128}$/.test(token))throw Error('abc_combined_issuer_token');
 const decode=(s,max)=>{
  if(typeof s!=='string'||s.length>Math.ceil(max/3)*4)throw Error('abc_combined_issuer_encoding');
  const b=Buffer.from(s,'base64');
  if(!b.length||b.length>max||b.toString('base64')!==s)throw Error('abc_combined_issuer_encoding');
  return b;
 };
 return async({request,subject,subjectBytes})=>{
  if(!Buffer.isBuffer(subjectBytes)||subjectBytes.length>2*1024*1024||!subject||subject.commit!==request?.commit||subject.repoPath!==request?.repoPath||subject.repository!==request?.repository||subject.sha256!==request?.sha256||!subjectBytes.equals(Buffer.from(JSON.stringify(subject)+'\n')))throw Error('abc_combined_issuer_subject');
  const subjectSha256=digest(subjectBytes);
  const body=JSON.stringify({schema:'ai-matchlab.three-plan-combined-issuer-request.v1',request,subject,subjectSha256,publicationAuthorized:false});
  if(Buffer.byteLength(body)>2*1024*1024)throw Error('abc_combined_issuer_request_limit');
  const r=await transport(url.href,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','Accept':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body,signal:AbortSignal.timeout(60000)});
  if(!r.ok||r.redirected||!/^application\/json(?:;|$)/i.test(r.headers.get('content-type')||''))throw Error('abc_combined_issuer_http');
  const reader=r.body?.getReader();
  if(!reader)throw Error('abc_combined_issuer_body');
  const chunks=[];let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4*1024*1024)throw Error('abc_combined_issuer_response_limit');chunks.push(Buffer.from(value));}}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(!data||Object.keys(data).sort().join('|')!=='bundle|query|response|schema|subjectSha256'||data.schema!=='ai-matchlab.three-plan-combined-issuer-response.v1'||data.subjectSha256!==subjectSha256)throw Error('abc_combined_issuer_binding');
  return {bundleBytes:decode(data.bundle,2*1024*1024),requestBytes:decode(data.query,8192),responseBytes:decode(data.response,128*1024)};
 };
}
