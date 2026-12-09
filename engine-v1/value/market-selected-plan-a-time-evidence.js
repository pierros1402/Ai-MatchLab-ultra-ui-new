import {assertThreePlanTimestampWindow} from './three-plan-research-report-timestamp-window.js';
import {createPublicKey,verify} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {digest,signature} from './unified-shadow.js';
import {validateMarketSelectedPlanAObservation} from './market-selected-plan-a-observation.js';
import {verifyMarketSelectedPlanAGitCustody} from './market-selected-plan-a-git-custody.js';

const schema='ai-matchlab.market-selected-plan-a-time-evidence.v1';
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const iso=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const keys=['schema','authorityId','keyId','repository','commit','repoPath','sha256','observedAt'];
const canonical=body=>Buffer.from(JSON.stringify(Object.fromEntries(keys.map(k=>[k,body[k]]))),'utf8');

/** Offline verification of an independently issued signed observation of Git
 * custody. The caller must pin the authority key fingerprint and repository
 * outside candidate-controlled storage. No issuer or trust is assumed here. */
export function verifyMarketSelectedPlanATimeEvidence({repoRoot,head,repoPath,expectedSha256,receipt,authority,expectedRepository}){
 if(!authority||!hash(authority.expectedKeySha256)||typeof authority.publicKeyPem!=='string'||typeof authority.authorityId!=='string'||!authority.authorityId||typeof authority.keyId!=='string'||!authority.keyId)throw Error('market_plan_a_time_authority_required');
 const key=createPublicKey(authority.publicKeyPem);
 if(key.asymmetricKeyType!=='ed25519'||digest(key.export({type:'spki',format:'der'}))!==authority.expectedKeySha256)throw Error('market_plan_a_time_key_pin_mismatch');
 if(typeof expectedRepository!=='string'||! /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(expectedRepository))throw Error('market_plan_a_time_repository_required');
 if(!receipt||typeof receipt!=='object'||Array.isArray(receipt)||Object.keys(receipt).sort().join('|')!==[...keys,'signature'].sort().join('|'))throw Error('market_plan_a_time_receipt_shape');
 const {signature:encoded,...body}=receipt;
 if(body.schema!==schema||body.authorityId!==authority.authorityId||body.keyId!==authority.keyId||body.repository!==expectedRepository||body.repoPath!==repoPath||body.sha256!==expectedSha256||!hash(body.sha256)||! /^[a-f0-9]{40}$/.test(body.commit||'')||!iso(body.observedAt))throw Error('market_plan_a_time_receipt_binding');
 if(typeof encoded!=='string'||! /^[A-Za-z0-9+/]{86}==$/.test(encoded))throw Error('market_plan_a_time_signature_encoding');
 const sig=Buffer.from(encoded,'base64');
 if(sig.length!==64||sig.toString('base64')!==encoded||!verify(null,canonical(body),key,sig))throw Error('market_plan_a_time_signature_invalid');
 const custody=verifyMarketSelectedPlanAGitCustody({repoRoot,head,repoPath,expectedSha256});
 if(custody.commit!==body.commit)throw Error('market_plan_a_time_commit_mismatch');
 const bytes=execFileSync('git',['-C',repoRoot,'show',body.commit+':'+repoPath],{maxBuffer:64*1024*1024});
 if(digest(bytes)!==body.sha256)throw Error('market_plan_a_time_bytes_mismatch');
 const observation=validateMarketSelectedPlanAObservation(JSON.parse(bytes.toString('utf8')));
 try{assertThreePlanTimestampWindow({observedAt:body.observedAt,generatedAt:observation.generatedAt,committedAt:custody.committedAt,kickoffs:observation.picks.map(p=>p.kickoffUtc)});}catch{throw Error('market_plan_a_time_outside_window');}
 return {status:'PINNED_AUTHORITY_TIME_EVIDENCE_VERIFIED',custody,authorityId:body.authorityId,keyId:body.keyId,authorityKeySha256:authority.expectedKeySha256,observedAt:body.observedAt,receiptSignature:signature(receipt),publicationAuthorized:false};
}
