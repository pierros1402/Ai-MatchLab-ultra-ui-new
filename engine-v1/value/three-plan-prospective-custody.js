import {execFileSync} from 'node:child_process';
import {digest,signature} from './unified-shadow.js';
import {verifyMarketSelectedPlanAGitCustody} from './market-selected-plan-a-git-custody.js';
import {verifyCommonMatchPlanBGitCustody} from './common-match-plan-b-git-custody.js';
import {verifyShadowPlanCGitCustody} from './shadow-plan-c-git-custody.js';
import {projectThreePlanProspectiveCandidate} from './three-plan-prospective-projection.js';

const verifiers=[verifyMarketSelectedPlanAGitCustody,verifyCommonMatchPlanBGitCustody,verifyShadowPlanCGitCustody];
const dirs=['market-selected-plan-a-candidates','common-match-plan-b-candidates','shadow-plan-c-candidates'];
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const dayValid=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;

/** Offline, exact input admission. Git chronology is not independent time
 * authority. No automatic discovery, model rerun, mutable checkout read,
 * public API enablement or publication grant. */
export function buildThreePlanProspectiveCustody({repoRoot,head,day,anchors,fixtureAnchor}={}){
 const hold=reason=>({status:'HOLD',reason,projection:null,publicationAuthorized:false,independentTrustedTimestamp:false});
 try{
  if(typeof repoRoot!=='string'||!repoRoot||! /^[a-f0-9]{40}$/.test(head||'')||!dayValid(day)||!Array.isArray(anchors)||anchors.length!==3)return hold('invalid_scope');
  const git=(...args)=>execFileSync('git',['-C',repoRoot,...args],{maxBuffer:64*1024*1024,timeout:30000});
  if(git('rev-parse','--is-shallow-repository').toString().trim()!=='false'||git('rev-parse',head+'^{commit}').toString().trim()!==head)return hold('invalid_history');
  // The fixture envelope must be the exact dated committed display artifact.
  if(fixtureAnchor?.repoPath!=='data/deploy-snapshots/'+day+'/fixtures.json'||!hash(fixtureAnchor.sha256))return hold('invalid_fixture_anchor');
  const fixtureBytes=git('show',head+':'+fixtureAnchor.repoPath);
  if(fixtureBytes.length>16*1024*1024||digest(fixtureBytes)!==fixtureAnchor.sha256)return hold('fixture_bytes_mismatch');
  const fixtureEnvelope=JSON.parse(fixtureBytes.toString('utf8'));
  const observations=[],proofs=[];
  for(let i=0;i<3;i++){
   const a=anchors[i],prefix='data/'+dirs[i]+'/'+day+'/';
   if(!a||!hash(a.sha256)||typeof a.repoPath!=='string'||!a.repoPath.startsWith(prefix)||! /^[a-f0-9]{64}\.json$/.test(a.repoPath.slice(prefix.length)))return hold('invalid_observation_anchor');
   const bytes=git('show',head+':'+a.repoPath);
   if(bytes.length>32*1024*1024||digest(bytes)!==a.sha256)return hold('observation_bytes_mismatch');
   const proof=verifiers[i]({repoRoot,head,repoPath:a.repoPath,expectedSha256:a.sha256});
   if(proof.status!=='ORIGINAL_GIT_BYTES_VERIFIED'||proof.publicationAuthorized!==false||proof.independentTrustedTimestamp!==false)return hold('invalid_custody_proof');
   observations.push(JSON.parse(bytes.toString('utf8')));proofs.push(proof);
  }
  const projection=projectThreePlanProspectiveCandidate({day,observations,fixtureEnvelope});
  if(projection.status!=='RESEARCH_CANDIDATE')return hold('projection_rejected');
  // Every prospective selection must have been recorded before its kickoff
  // by its own immutable candidate commit; the original validators do this.
  const body={schema:'ai-matchlab.three-plan-prospective-custody.v1',status:'GIT_CUSTODY_VERIFIED_RESEARCH_ONLY',day,head,fixtureAnchor:{...fixtureAnchor},proofs,projection,publicationAuthorized:false,independentTrustedTimestamp:false};
  return {...body,custodySignature:signature(body)};
 }catch{return hold('custody_verification_failed');}
}
