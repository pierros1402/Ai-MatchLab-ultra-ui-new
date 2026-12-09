import {execFileSync} from 'node:child_process';
import {digest} from './unified-shadow.js';
import {buildThreePlanTimestampSubject} from './three-plan-research-report-timestamp-subject.js';
import {assertThreePlanTimestampWindow} from './three-plan-research-report-timestamp-window.js';

// Issuer-side preflight: the request never chooses the repository, ref,
// working directory, clock or trust policy. This is not a signed receipt.
export function admitThreePlanIssuerRequest({body,repoRoot,expectedRepository,maximumAccuracyMs,env=process.env,now=Date.now,requireProspective=true,git=args=>execFileSync('git',['-C',repoRoot,...args],{encoding:'utf8',timeout:20000,maxBuffer:1024*1024}).trim()}={}){
 if(env.AIML_THREE_PLAN_COMBINED_ISSUER_SERVER_ENABLED!=='1')return {status:'DISABLED',publicationAuthorized:false};
 if(expectedRepository!=='pierros1402/Ai-MatchLab-ultra-ui-new'||!Number.isSafeInteger(maximumAccuracyMs)||maximumAccuracyMs<1000||maximumAccuracyMs>60000)throw Error('abc_issuer_admission_config');
 if(!Buffer.isBuffer(body)||body.length<1||body.length>2*1024*1024)throw Error('abc_issuer_admission_size');
 const r=JSON.parse(body.toString('utf8'));
 if(!r||Object.keys(r).sort().join('|')!=='publicationAuthorized|request|schema|subject|subjectSha256'||r.schema!=='ai-matchlab.three-plan-combined-issuer-request.v1'||r.publicationAuthorized!==false||r.request?.repository!==expectedRepository)throw Error('abc_issuer_admission_request');
 // Exact configured public origin; reject alternate remotes and local paths.
 const remote='https://github.com/'+expectedRepository+'.git';
 if(git(['remote','get-url','origin'])!==remote||git(['rev-parse','--is-shallow-repository'])!=='false')throw Error('abc_issuer_admission_origin');
 const remoteHead=()=>{
  const row=git(['ls-remote','--refs',remote,'refs/heads/main']);
  const m=row.match(/^([a-f0-9]{40})\s+refs\/heads\/main$/);
  if(!m)throw Error('abc_issuer_admission_remote');
  return m[1];
 };
 const head=remoteHead();
 // A stale local mirror fails closed; mirror updates belong to a separate job.
 if(git(['rev-parse','HEAD'])!==head)throw Error('abc_issuer_admission_stale_mirror');
 const subject=buildThreePlanTimestampSubject({repoRoot,head,request:r.request,expectedRepository});
 const subjectBytes=Buffer.from(JSON.stringify(subject)+'\n');
 if(!subjectBytes.equals(Buffer.from(JSON.stringify(r.subject)+'\n'))||digest(subjectBytes)!==r.subjectSha256)throw Error('abc_issuer_admission_subject');
 if(remoteHead()!==head)throw Error('abc_issuer_admission_remote_drift');
 const checkedAt=new Date(now()).toISOString();
 if(requireProspective)assertThreePlanTimestampWindow({...subject,observedAt:checkedAt,accuracyMs:maximumAccuracyMs});
 return {status:'ISSUER_PREFLIGHT_ONLY',head,subject,subjectBytes,subjectSha256:r.subjectSha256,checkedAt,independentRemoteObservationVerified:false,publicationAuthorized:false};
}
