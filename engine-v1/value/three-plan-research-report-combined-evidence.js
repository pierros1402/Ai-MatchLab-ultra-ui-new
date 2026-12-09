import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {digest} from './unified-shadow.js';
import {verifyThreePlanRfc3161} from './three-plan-research-report-rfc3161.js';
import {buildThreePlanTimestampSubject,evaluateThreePlanTimestampSubject} from './three-plan-research-report-timestamp-subject.js';

// Verify attestation provenance and timestamp on the SAME bundle bytes.
// This is additional research evidence, never an Ed25519 receipt substitute.
export function verifyThreePlanCombinedEvidence({repoRoot,head,request,expectedRepository,bundleBytes,responseBytes,requestBytes,trust}){
 if(!trust||trust.repository!==expectedRepository||! /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(expectedRepository||'')||! /^\.github\/workflows\/[A-Za-z0-9_.-]+\.yml$/.test(trust.workflow||'')||! /^[a-f0-9]{40}$/.test(trust.sourceCommit||'')||!Buffer.isBuffer(bundleBytes)||bundleBytes.length<1||bundleBytes.length>2*1024*1024)throw Error('abc_combined_trust');
 const subject=buildThreePlanTimestampSubject({repoRoot,head,request,expectedRepository});
 const subjectBytes=Buffer.from(JSON.stringify(subject)+'\n');
 const timestamp=verifyThreePlanRfc3161({subjectBytes:bundleBytes,responseBytes,requestBytes,caPem:trust.caPem,caSha256:trust.caSha256,policyOid:trust.policyOid,maximumAccuracyMs:trust.maximumAccuracyMs});
 const dir=mkdtempSync(join(tmpdir(),'abc-combined-'));
 try{
  writeFileSync(join(dir,'subject.json'),subjectBytes,{flag:'wx',mode:0o600});
  writeFileSync(join(dir,'bundle.json'),bundleBytes,{flag:'wx',mode:0o600});
  const output=execFileSync('gh',['attestation','verify','subject.json','--bundle','bundle.json','--repo',expectedRepository,'--signer-workflow',expectedRepository+'/'+trust.workflow,'--source-digest',trust.sourceCommit,'--deny-self-hosted-runners','--format','json'],{cwd:dir,timeout:30000,maxBuffer:2*1024*1024,encoding:'utf8',stdio:['ignore','pipe','pipe']});
  const verified=JSON.parse(output);
  if(!Array.isArray(verified)||verified.length!==1)throw Error('abc_combined_attestation');
  const window=evaluateThreePlanTimestampSubject({repoRoot,head,request,expectedRepository,subject,observedAt:timestamp.observedAt,accuracyMs:timestamp.accuracyMs});
  return {status:'COMBINED_RESEARCH_EVIDENCE_VERIFIED',subjectSignature:subject.subjectSignature,subjectSha256:digest(subjectBytes),bundleSha256:digest(bundleBytes),timestamp,window,independentRemoteObservationVerified:false,publicationAuthorized:false};
 }finally{rmSync(dir,{recursive:true,force:true});}
}
