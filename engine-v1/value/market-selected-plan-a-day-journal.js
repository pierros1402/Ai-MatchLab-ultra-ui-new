import { execFileSync } from 'node:child_process';
import { digest,signature } from './unified-shadow.js';
import { settleMarketSelectedPlanAFromGitStores } from './market-selected-plan-a-truth-store.js';

const slot=p=>[p.canonicalMatchId,p.market].join('|');
function summarize(rows){
 const wins=rows.filter(p=>p.result==='WIN').length,losses=rows.filter(p=>p.result==='LOSS').length;
 return {picks:rows.length,uniqueMatches:new Set(rows.map(p=>p.canonicalMatchId)).size,wins,losses,settled:wins+losses,voids:rows.filter(p=>p.result==='VOID').length,unresolved:rows.filter(p=>p.result==='UNRESOLVED').length,hitRate:wins+losses?wins/(wins+losses):null};
}
/** Read-only daily candidate journal from an explicitly pinned Git tree.
 * First committed selection per match/market wins; never count repeated observations. */
export function projectMarketSelectedPlanADay({repoRoot,head,day}){
 if(!/^[a-f0-9]{40}$/.test(head||'')||!/^\d{4}-\d{2}-\d{2}$/.test(day||''))throw Error('market_plan_a_journal_input_invalid');
 const git=(...args)=>execFileSync('git',['-C',repoRoot,...args],{maxBuffer:64*1024*1024});
 if(git('rev-parse',head+'^{commit}').toString().trim()!==head||git('rev-parse','--is-shallow-repository').toString().trim()!=='false')throw Error('market_plan_a_journal_history_invalid');
 const prefix='data/market-selected-plan-a-candidates/'+day+'/';
 const files=git('ls-tree','-r','--name-only','-z',head,'--',prefix).toString().split('\0').filter(Boolean).sort();
 const records=[],selected=new Map(),conflicts=[],blocked=[];
 // Inspect all reachable changes, including deleted paths and merge-parent changes.
 // Disable rename detection so a move cannot hide a removed observation.
 const historical=[...new Set(git('log','--full-history','-m','--no-renames','--format=','--name-only','-z',head,'--',prefix).toString('utf8').split('\0').filter(Boolean))].sort();
 const present=new Set(files);
 for(const repoPath of historical){
  if(!repoPath.startsWith(prefix)||! /^[a-f0-9]{64}\.json$/.test(repoPath.slice(prefix.length)))throw Error('market_plan_a_journal_history_path_invalid');
  if(!present.has(repoPath))blocked.push({repoPath,reason:'historical_capture_missing_from_tree'});
 }
 for(const repoPath of files){
  if(!repoPath.startsWith(prefix)||! /^[a-f0-9]{64}\.json$/.test(repoPath.slice(prefix.length)))throw Error('market_plan_a_journal_path_invalid');
  try{
   const bytes=git('show',head+':'+repoPath),observation=JSON.parse(bytes.toString('utf8'));
   if(observation.date!==day)throw Error('market_plan_a_journal_day_mismatch');
   const settlement=settleMarketSelectedPlanAFromGitStores({observation,custodyInput:{repoRoot,head,repoPath,expectedSha256:digest(bytes)},truthHead:head});
   records.push({observation,settlement});
  }catch(error){blocked.push({repoPath,reason:String(error?.message||error)});}
 }
 records.sort((a,b)=>Date.parse(a.settlement.report.custody.committedAt)-Date.parse(b.settlement.report.custody.committedAt)||Date.parse(a.observation.generatedAt)-Date.parse(b.observation.generatedAt)||a.observation.observationSignature.localeCompare(b.observation.observationSignature));
 // Do not guess which opposing pick came first when both share one commit time.
 const ambiguous=new Set(),firstTime=new Map();
 for(const {observation,settlement} of records){
  const time=Date.parse(settlement.report.custody.committedAt);
  for(const p of observation.picks){
   const key=slot(p),first=firstTime.get(key);
   if(!first)firstTime.set(key,{time,pick:p.pick});
   else if(first.time===time&&first.pick!==p.pick)ambiguous.add(key);
  }
 }
 for(const {observation,settlement} of records){
  for(const row of settlement.report.rows){
   const key=slot(row);
   if(ambiguous.has(key)){conflicts.push({key,reason:'ambiguous_first_commit_side'});continue;}
   const prior=selected.get(key);
   if(prior){
    if(prior.pick!==row.pick)conflicts.push({key,reason:'later_opposing_selection_ignored'});
    continue;
   }
   selected.set(key,{...row,observationSignature:observation.observationSignature,firstCommittedAt:settlement.report.custody.committedAt,truthSourceSignature:settlement.truthSource.sourceSignature});
  }
 }
 const picks=blocked.length?[]:[...selected.values()];
 const body={schema:'ai-matchlab.market-selected-plan-a-day-journal.v1',id:'market-selected-plan-a',label:'Plan A',date:day,head,
  status:blocked.length?'HOLD':records.length?'RESEARCH_ONLY':'NOT_AVAILABLE',publicationAuthorized:false,analysisComplete:false,zeroPicksCertified:false,
  count:picks.length,picks,summary:summarize(picks),records:records.map(r=>({observationSignature:r.observation.observationSignature,reportSignature:r.settlement.reportSignature})),conflicts,blocked};
 return {...body,reportSignature:signature(body)};
}
