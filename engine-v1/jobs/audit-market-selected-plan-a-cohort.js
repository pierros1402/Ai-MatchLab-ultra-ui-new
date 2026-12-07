import { buildFirstObservedFourPlanEvaluation } from '../value/four-plan-evaluator-first-observed-adapter.js';
import { normalizedMarket } from '../value/unified-shadow.js';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root=process.cwd();
const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
if(git('rev-parse','--is-shallow-repository')!=='false') throw Error('full_history_required');
if(git('status','--porcelain','--untracked-files=no')) throw Error('clean_tracked_tree_required');
const head=git('rev-parse','HEAD');
const startDay='2026-07-28',endDay='2026-12-06';
const days=Array.from({length:132},(_,i)=>new Date(Date.UTC(2026,6,28+i)).toISOString().slice(0,10));
const result=buildFirstObservedFourPlanEvaluation({repoRoot:root,startDay,endDay,days});
const buckets={}, rejected={}, seen=new Set();
const qualifiedDays=new Set(result.daySummary.filter(d=>d.allFourFirstObserved===true&&d.universeExact===true&&d.planAFreezeProven===true).map(d=>d.day));
for(const row of result.rows){
  const n=normalizedMarket(row);
  if(!n||(n[0]==='OU25'&&n[1]!=='over'))continue;
  const key=[row.day,row.plan,row.canonicalMatchId,...n].join('|');
  let reason=null;
  if(seen.has(key))throw Error('duplicate_evaluation_slot:'+key);
  seen.add(key);
  if(!qualifiedDays.has(row.day))reason='day_not_fully_qualified';
  else if(row.preKickoffProven!==true||row.comparisonMatched!==true)reason='missing_timing_or_settlement_join';
  else if(!['WIN','LOSS'].includes(row.result))reason='non_binary_result';
  if(reason){rejected[reason]=(rejected[reason]||0)+1;continue;}
  const k=row.plan+'|'+n[0];
  const b=buckets[k]??={wins:0,losses:0};
  b[row.result==='WIN'?'wins':'losses']++;
}
for(const b of Object.values(buckets)){b.settled=b.wins+b.losses;b.hitRate=b.wins/b.settled;}
if(git('rev-parse','HEAD')!==head||git('status','--porcelain','--untracked-files=no'))throw Error('source_drift');
console.log(JSON.stringify({schema:'ai-matchlab.market-selected-plan-a-cohort-diagnostic.v1',head,startDay,endDay,calendarDays:days.length,qualifiedDays:[...qualifiedDays].sort(),buckets,rejected,publicationAuthorized:false,historicalExclusionLedgerApplied:false,daySummary:result.daySummary},null,2));
