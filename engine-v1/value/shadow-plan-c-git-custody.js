import { execFileSync } from 'node:child_process';
import { digest } from './unified-shadow.js';
import { validateShadowPlanCObservation } from './shadow-plan-c.js';

/** Verify original Git bytes on a caller-pinned history. Git committer time is
 * evidence of repository chronology, not an independent trusted timestamp. */
export function verifyShadowPlanCGitCustody({repoRoot,head,repoPath,expectedSha256}){
  if(!/^[a-f0-9]{40}$/.test(head||'')||!/^[a-f0-9]{64}$/.test(expectedSha256||'')||
    !/^data\/shadow-plan-c-candidates\/\d{4}-\d{2}-\d{2}\/[a-f0-9]{64}\.json$/.test(repoPath||''))throw Error('shadow_plan_c_custody_input_invalid');
  const git=(...args)=>execFileSync('git',['-C',repoRoot,...args],{maxBuffer:64*1024*1024});
  const txt=(...args)=>git(...args).toString('utf8').trim();
  if(txt('rev-parse','--is-shallow-repository')!=='false')throw Error('shadow_plan_c_custody_shallow_history');
  if(txt('rev-parse',head+'^{commit}')!==head)throw Error('shadow_plan_c_custody_head_invalid');
  const additions=txt('log','--full-history','--diff-filter=A','--format=%H',head,'--',repoPath).split(/\r?\n/).filter(Boolean);
  if(additions.length!==1)throw Error('shadow_plan_c_custody_addition_not_unique');
  const commit=additions[0];
  const bytes=git('show',commit+':'+repoPath);
  if(digest(bytes)!==expectedSha256||!git('show',head+':'+repoPath).equals(bytes))throw Error('shadow_plan_c_custody_bytes_mismatch');
  const observation=validateShadowPlanCObservation(JSON.parse(bytes.toString('utf8')));
  if(repoPath!==`data/shadow-plan-c-candidates/${observation.date}/${observation.observationSignature}.json`)throw Error('shadow_plan_c_custody_path_mismatch');
  const changes=txt('log','--full-history','--format=%H',head,'--',repoPath).split(/\r?\n/).filter(Boolean);
  if(changes.length!==1||changes[0]!==commit)throw Error('shadow_plan_c_custody_history_mutated');
  const committedAt=txt('show','-s','--format=%cI',commit), time=Date.parse(committedAt);
  if(!Number.isFinite(time)||time<Date.parse(observation.generatedAt)||observation.picks.some(p=>time>=Date.parse(p.kickoffUtc)))throw Error('shadow_plan_c_custody_time_invalid');
  return {status:'ORIGINAL_GIT_BYTES_VERIFIED',head,commit,committedAt,repoPath,sha256:expectedSha256,observationSignature:observation.observationSignature,count:observation.count,independentTrustedTimestamp:false,publicationAuthorized:false};
}
