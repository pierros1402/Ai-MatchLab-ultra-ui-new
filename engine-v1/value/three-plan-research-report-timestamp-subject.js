import {execFileSync} from 'node:child_process';
import {digest,signature} from './unified-shadow.js';
import {verifyMarketSelectedPlanAGitCustody} from './market-selected-plan-a-git-custody.js';
import {verifyCommonMatchPlanBGitCustody} from './common-match-plan-b-git-custody.js';
import {verifyShadowPlanCGitCustody} from './shadow-plan-c-git-custody.js';
import {validateMarketSelectedPlanAObservation} from './market-selected-plan-a-observation.js';
import {validateCommonMatchPlanBObservation} from './common-match-plan-b.js';
import {validateShadowPlanCObservation} from './shadow-plan-c.js';
import {assertThreePlanTimestampWindow} from './three-plan-research-report-timestamp-window.js';
const kinds=['market-selected-plan-a','common-match-plan-b','shadow-plan-c'];
const custody=[verifyMarketSelectedPlanAGitCustody,verifyCommonMatchPlanBGitCustody,verifyShadowPlanCGitCustody];
const validate=[validateMarketSelectedPlanAObservation,validateCommonMatchPlanBObservation,validateShadowPlanCObservation];
// Bind a timestamp subject to exactly one immutable candidate. No claim that
// timestamp issuance alone establishes remote observation or signer authority.
export function buildThreePlanTimestampSubject({repoRoot,head,request,expectedRepository}){
 if(!request||Object.keys(request).sort().join('|')!=='commit|repoPath|repository|schema|sha256'||request.repository!==expectedRepository||! /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(expectedRepository||'')||! /^[a-f0-9]{40}$/.test(head||'')||! /^[a-f0-9]{40}$/.test(request.commit||'')||! /^[a-f0-9]{64}$/.test(request.sha256||''))throw Error('abc_timestamp_subject_binding');
 const i=kinds.findIndex(k=>request.schema==='ai-matchlab.'+k+'-time-evidence.v1');
 if(i<0||typeof request.repoPath!=='string'||!request.repoPath.startsWith('data/'+kinds[i]+'-candidates/'))throw Error('abc_timestamp_subject_plan');
 const proof=custody[i]({repoRoot,head,repoPath:request.repoPath,expectedSha256:request.sha256});
 if(proof.commit!==request.commit)throw Error('abc_timestamp_subject_commit');
 const bytes=execFileSync('git',['-C',repoRoot,'show',proof.commit+':'+request.repoPath],{maxBuffer:64*1024*1024});
 if(digest(bytes)!==request.sha256)throw Error('abc_timestamp_subject_bytes');
 const observation=validate[i](JSON.parse(bytes.toString('utf8')));
 const body={schema:'ai-matchlab.three-plan-timestamp-subject.v1',repository:expectedRepository,commit:proof.commit,repoPath:request.repoPath,sha256:request.sha256,plan:['A','B','C'][i],generatedAt:observation.generatedAt,committedAt:proof.committedAt,kickoffs:(i===1?observation.matches:observation.picks).map(p=>p.kickoffUtc),publicationAuthorized:false};
 return {...body,subjectSignature:signature(body)};
}
// Rebuild from source at verification, never accept caller-provided deadlines.
// observedAt must come from a separately verified cryptographic token.
export function evaluateThreePlanTimestampSubject({repoRoot,head,request,expectedRepository,subject,observedAt,accuracyMs}){
 const actual=buildThreePlanTimestampSubject({repoRoot,head,request,expectedRepository});
 if(signature(subject)!==signature(actual))throw Error('abc_timestamp_subject_mismatch');
 if(accuracyMs===undefined)throw Error('abc_timestamp_accuracy_required');
 const window=assertThreePlanTimestampWindow({...actual,observedAt,accuracyMs});
 return {status:'TIMESTAMP_WINDOW_ONLY',subjectSignature:actual.subjectSignature,...window,independentRemoteObservationVerified:false,publicationAuthorized:false};
}
