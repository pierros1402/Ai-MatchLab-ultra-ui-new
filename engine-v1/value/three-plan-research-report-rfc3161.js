import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,X509Certificate} from 'node:crypto';
const hash=b=>createHash('sha256').update(b).digest('hex');
const bounded=(b,max)=>Buffer.isBuffer(b)&&b.length>0&&b.length<=max;
// Verify exact timestamped bytes with an externally pinned CA and policy.
// No network, no supplied trust root from the timestamp itself, no receipt
// conversion, no claim of independent observation of a remote Git ref.
export function verifyThreePlanRfc3161({subjectBytes,responseBytes,requestBytes,caPem,caSha256,policyOid,maximumAccuracyMs}){
 if(!bounded(subjectBytes,2*1024*1024)||!bounded(responseBytes,128*1024)||!bounded(requestBytes,8192)||typeof caPem!=='string'||Buffer.byteLength(caPem)>32768||! /^[a-f0-9]{64}$/.test(caSha256||'')||hash(Buffer.from(caPem))!==caSha256||! /^\d+(?:\.\d+)+$/.test(policyOid||'')||!Number.isSafeInteger(maximumAccuracyMs)||maximumAccuracyMs<1000||maximumAccuracyMs>60000)throw Error('abc_rfc3161_inputs');
 const certs=caPem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g)||[];
 if(certs.length!==1||!new X509Certificate(certs[0]).ca||caPem.trim()!==certs[0])throw Error('abc_rfc3161_ca');
 const dir=mkdtempSync(join(tmpdir(),'abc-rfc3161-'));
 try{
  mkdirSync(join(dir,'empty-ca'),{mode:0o700});
  for(const [name,bytes] of [['subject',subjectBytes],['response',responseBytes],['request',requestBytes],['root',caPem]])writeFileSync(join(dir,name),bytes,{mode:0o600,flag:'wx'});
  const run=(args)=>execFileSync('openssl',args,{cwd:dir,timeout:10000,maxBuffer:512*1024,encoding:'utf8',env:{...process.env,LC_ALL:'C',SSL_CERT_FILE:join(dir,'root'),SSL_CERT_DIR:join(dir,'empty-ca')},stdio:['ignore','pipe','pipe']});
  const decoded=run(['ts','-reply','-in','response','-text']);
  const field=(name)=>{const a=decoded.split('\n').filter(l=>l.startsWith(name+': '));if(a.length!==1)throw Error('abc_rfc3161_field');return a[0].slice(name.length+2).trim();};
  if(field('Status')!=='Granted.'||field('Policy OID')!==policyOid||field('Hash Algorithm')!=='sha256')throw Error('abc_rfc3161_policy');
  const date=field('Time stamp');
  if(!/^[A-Z][a-z]{2} +\d{1,2} \d{2}:\d{2}:\d{2} \d{4} GMT$/.test(date)||!Number.isFinite(Date.parse(date)))throw Error('abc_rfc3161_time');
  const observedAt=new Date(date).toISOString();
  // Require a conservative externally admitted accuracy ceiling; a missing
  // signed accuracy field is not interpreted as zero. Check explicit fields.
  const accuracy=field('Accuracy');
  if(accuracy!=='unspecified'){
   const m=accuracy.match(/^0x([0-9A-Fa-f]+|[0-9]+) seconds, 0x([0-9A-Fa-f]+|[0-9]+) millis, 0x([0-9A-Fa-f]+|[0-9]+) micros$/);
   if(!m)throw Error('abc_rfc3161_accuracy_format');
   const ms=parseInt(m[1],16)*1000+parseInt(m[2],16)+Math.ceil(parseInt(m[3],16)/1000);
   if(!Number.isSafeInteger(ms)||ms>maximumAccuracyMs)throw Error('abc_rfc3161_accuracy');
  }
  // Require nonce binding; query verification checks its exact value.
  if(!/^0x[0-9a-f]+$/i.test(field('Nonce')))throw Error('abc_rfc3161_nonce');
  // Extract the signed token's certificate chain as untrusted intermediates.
  // The explicitly pinned root remains the sole trust anchor.
  run(['ts','-reply','-in','response','-token_out','-out','token.der']);
  run(['pkcs7','-inform','DER','-in','token.der','-print_certs','-out','chain.pem']);
  // OpenSSL uses the explicitly pinned root, not default CA locations.
  for(const binding of [['-queryfile','request'],['-data','subject']]){
   const result=run(['ts','-verify',...binding,'-in','response','-CAfile','root','-untrusted','chain.pem','-CApath','empty-ca','-CAstore','file:'+join(dir,'empty-ca'),'-attime',String(Math.floor(Date.parse(observedAt)/1000))]);
   if(result.trim()!=='Verification: OK')throw Error('abc_rfc3161_verify');
  }
  return {status:'RFC3161_TOKEN_VERIFIED',observedAt,accuracyMs:maximumAccuracyMs,subjectSha256:hash(subjectBytes),responseSha256:hash(responseBytes),caSha256,policyOid,independentRemoteObservationVerified:false,publicationAuthorized:false};
 }finally{rmSync(dir,{recursive:true,force:true});}
}
