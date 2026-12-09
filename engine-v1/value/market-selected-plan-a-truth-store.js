import { execFileSync } from 'node:child_process';
import { digest,signature } from './unified-shadow.js';
import { settleMarketSelectedPlanACandidate } from './market-selected-plan-a-settlement.js';

/** Read only the two authoritative store prefixes from an exact committed tree.
 * No runtime fallback, no deployment snapshot, no comparison-derived truth. */
export function loadMarketSelectedPlanATruth({repoRoot,head,day}){
  if(!/^[a-f0-9]{40}$/.test(head||'')||!/^\d{4}-\d{2}-\d{2}$/.test(day||''))throw Error('market_plan_a_truth_source_invalid');
  const git=(...args)=>execFileSync('git',['-C',repoRoot,...args],{maxBuffer:64*1024*1024});
  if(git('rev-parse',head+'^{commit}').toString().trim()!==head)throw Error('market_plan_a_truth_head_invalid');
  const canonicalFixtures=[],verifiedResults=[],files=[];
  for(const kind of ['canonical-fixtures','final-results']){
    const prefix='data/'+kind+'/'+day+'/';
    const paths=git('ls-tree','-r','--name-only','-z',head,'--',prefix).toString('utf8').split('\0').filter(Boolean).sort();
    for(const file of paths){
      if(!file.startsWith(prefix)||!/^[-A-Za-z0-9_.]+\.json$/.test(file.slice(prefix.length)))throw Error('market_plan_a_truth_path_invalid:'+file);
      const bytes=git('show',head+':'+file),row=JSON.parse(bytes.toString('utf8'));
      files.push({path:file,sha256:digest(bytes)});
      if(kind==='canonical-fixtures'){
        if(row.dayKey!==day||!Array.isArray(row.fixtures)||row.count!==row.fixtures.length)throw Error('market_plan_a_canonical_envelope_invalid:'+file);
        for(const f of row.fixtures){
          if(f.dayKey!==day||typeof f.canonicalId!=='string')throw Error('market_plan_a_canonical_row_invalid:'+file);
          canonicalFixtures.push(f);
        }
      }else{
        if(row.schema!=='ai-matchlab.verified-final-result.v1'||row.date!==day||row.dayKey!==day||file!==prefix+row.matchId+'.json')throw Error('market_plan_a_final_envelope_invalid:'+file);
        verifiedResults.push(row);
      }
    }
  }
  if(!files.some(f=>f.path.startsWith('data/canonical-fixtures/')))throw Error('market_plan_a_canonical_store_missing');
  return {head,day,canonicalFixtures,verifiedResults,files,sourceSignature:signature({head,day,files})};
}
export function settleMarketSelectedPlanAFromGitStores({observation,custodyInput,truthHead}){
  const source=loadMarketSelectedPlanATruth({repoRoot:custodyInput.repoRoot,head:truthHead,day:observation.date});
  const ancestry=execFileSync('git',['-C',custodyInput.repoRoot,'merge-base','--is-ancestor',custodyInput.head,truthHead]);
  const report=settleMarketSelectedPlanACandidate({observation,custodyInput,canonicalFixtures:source.canonicalFixtures,verifiedResults:source.verifiedResults});
  const body={schema:'ai-matchlab.market-selected-plan-a-git-settlement.v1',report,truthSource:{head:source.head,day:source.day,files:source.files,sourceSignature:source.sourceSignature},publicationAuthorized:false};
  return {...body,reportSignature:signature(body)};
}
