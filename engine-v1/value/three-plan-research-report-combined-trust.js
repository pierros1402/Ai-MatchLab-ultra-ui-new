import fs from 'node:fs';
import path from 'node:path';
import {X509Certificate} from 'node:crypto';
import {digest} from './unified-shadow.js';
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function pinned(file,sha,max){
 if(typeof file!=='string'||!path.isAbsolute(file)||!hash(sha))throw Error('abc_combined_admission_required');
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{
  const st=fs.fstatSync(fd);
  if(!st.isFile()||st.size<1||st.size>max)throw Error('abc_combined_admission_file');
  const bytes=fs.readFileSync(fd);
  if(bytes.length>max||digest(bytes)!==sha)throw Error('abc_combined_admission_pin');
  return bytes;
 }finally{fs.closeSync(fd);}
}
// Operator-pinned policy and separately pinned supporting evidence.
// Matching bytes do not themselves establish approval or external custody.
export function loadThreePlanCombinedTrust({expectedRepository,env=process.env}){
 const file=env.AIML_THREE_PLAN_COMBINED_ADMISSION_FILE,sha=env.AIML_THREE_PLAN_COMBINED_ADMISSION_SHA256;
 const a=JSON.parse(pinned(file,sha,65536).toString('utf8'));
 const keys=['schema','repository','workflow','sourceCommit','caSha256','policyOid','maximumAccuracyMs','accuracyEvidenceSha256','custodyEvidenceSha256','purpose'];
 if(!a||Object.keys(a).sort().join('|')!==keys.sort().join('|')||a.schema!=='ai-matchlab.three-plan-combined-admission.v1'||a.purpose!=='COMBINED_RESEARCH_EVIDENCE_ONLY'||a.repository!==expectedRepository||! /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(a.repository||'')||! /^\.github\/workflows\/[A-Za-z0-9_.-]+\.yml$/.test(a.workflow||'')||! /^[a-f0-9]{40}$/.test(a.sourceCommit||'')||!hash(a.caSha256)||!hash(a.accuracyEvidenceSha256)||!hash(a.custodyEvidenceSha256)||! /^\d+(?:\.\d+)+$/.test(a.policyOid||'')||!Number.isSafeInteger(a.maximumAccuracyMs)||a.maximumAccuracyMs<1000||a.maximumAccuracyMs>60000)throw Error('abc_combined_admission_binding');
 const caFile=env.AIML_THREE_PLAN_COMBINED_CA_FILE,accuracyFile=env.AIML_THREE_PLAN_COMBINED_ACCURACY_EVIDENCE_FILE,custodyFile=env.AIML_THREE_PLAN_COMBINED_CUSTODY_EVIDENCE_FILE;
 const caPem=pinned(caFile,a.caSha256,32768).toString('utf8');
 pinned(accuracyFile,a.accuracyEvidenceSha256,2*1024*1024);
 pinned(custodyFile,a.custodyEvidenceSha256,2*1024*1024);
 if(new Set([file,caFile,accuracyFile,custodyFile].map(x=>fs.realpathSync(x))).size!==4||new Set([sha,a.caSha256,a.accuracyEvidenceSha256,a.custodyEvidenceSha256]).size!==4)throw Error('abc_combined_admission_separation');
 const certs=caPem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g)||[];
 if(certs.length!==1||!new X509Certificate(certs[0]).ca||caPem.trim()!==certs[0])throw Error('abc_combined_admission_ca');
 return {...a,caPem,admissionSha256:sha,admissionStatus:'OPERATOR_PIN_MATCHED',independentRemoteObservationVerified:false,publicationAuthorized:false};
}
