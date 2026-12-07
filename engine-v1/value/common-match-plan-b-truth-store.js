import { execFileSync } from 'node:child_process';
import { digest,signature } from './unified-shadow.js';
import { loadMarketSelectedPlanATruth } from './market-selected-plan-a-truth-store.js';
import { settleCommonMatchPlanBCandidate } from './common-match-plan-b-settlement.js';
import { validateCommonMatchPlanBObservation } from './common-match-plan-b.js';
import { verifyMarketSelectedPlanAGitCustody } from './market-selected-plan-a-git-custody.js';
import { validateMarketSelectedPlanAObservation } from './market-selected-plan-a-observation.js';

/** Read committed truth only. The caller pins both heads; independent time is not inferred. */
export function settleCommonMatchPlanBFromGitStores({observation,custodyInput,truthHead}){
 validateCommonMatchPlanBObservation(observation);
 const {repoRoot,head}=custodyInput;
 const git=(...args)=>execFileSync('git',['-C',repoRoot,...args],{maxBuffer:64*1024*1024});
 const source=loadMarketSelectedPlanATruth({repoRoot,head:truthHead,day:observation.date});
 git('merge-base','--is-ancestor',head,truthHead);
 const report=settleCommonMatchPlanBCandidate({observation,custodyInput,canonicalFixtures:source.canonicalFixtures,verifiedResults:source.verifiedResults});
 const prefix='data/market-selected-plan-a-candidates/'+observation.date+'/';
 const parent=git('rev-parse',report.custody.commit+'^').toString().trim();
 const matches=[];
 for(const p of git('ls-tree','-r','--name-only','-z',parent,'--',prefix).toString().split('\0').filter(Boolean)){
  const bytes=git('show',parent+':'+p),a=validateMarketSelectedPlanAObservation(JSON.parse(bytes.toString('utf8')));
  if(a.sourceCaptureSignature===observation.sourceCaptureSignature&&JSON.stringify(a.sourceCapture)===JSON.stringify(observation.sourceCapture)){
   const proof=verifyMarketSelectedPlanAGitCustody({repoRoot,head:truthHead,repoPath:p,expectedSha256:digest(bytes)});
   git('merge-base','--is-ancestor',proof.commit,parent);
   matches.push(proof);
  }
 }
 if(matches.length!==1)throw Error('common_plan_b_settlement_shared_custody_missing');
 // Recheck B immutability through the later truth head, not just the earlier capture head.
 const later=settleCommonMatchPlanBCandidate({observation,custodyInput:{...custodyInput,head:truthHead},canonicalFixtures:source.canonicalFixtures,verifiedResults:source.verifiedResults});
 if(later.custody.commit!==report.custody.commit)throw Error('common_plan_b_settlement_custody_changed');
 const body={schema:'ai-matchlab.common-match-plan-b-git-settlement.v1',report:later,sharedCaptureCustody:matches[0],truthSource:{head:source.head,day:source.day,files:source.files,sourceSignature:source.sourceSignature},independentTrustedTimestamp:false,publicationAuthorized:false};
 return {...body,reportSignature:signature(body)};
}
