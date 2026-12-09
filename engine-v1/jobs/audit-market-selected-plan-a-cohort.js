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
// Independently bind every exclusion to the exact stored comparison row.
// No fuzzy matching; the canonical identity key is used only after raw parity.
const ledgerPath='data/value-comparison/historical-exclusions.json';
const ledger=JSON.parse(fs.readFileSync(path.join(root,ledgerPath),'utf8'));
if(ledger.schema!=='ai-matchlab.historical-value-statistics-exclusions.v1'||ledger.ok!==true||ledger.status!=='active'||ledger.entries?.length!==58||ledger.counts?.planA!==32||ledger.counts?.planA2!==26)throw Error('historical_exclusion_contract_invalid');
const exclusionKeys=new Map(), exclusionIds=new Set(), excludedApplied=[];
const planCounts={A:0,A2:0};
for(const e of ledger.entries){
  const c=e.comparison;
  if(!['A','A2'].includes(e.plan)||!/^\d{4}-\d{2}-\d{2}$/.test(e.day)||c?.file!==`data/value-comparison/${e.day}.json`||!Number.isInteger(c.pickIndex)||c.pickIndex<0||!e.exclusionId||exclusionIds.has(e.exclusionId)||e.exclusion?.reason!=='minimum_recent_sample'||e.exclusion?.statisticalOnly!==true||e.exclusion?.frozenObservationMutated!==false||e.eligibilityEvidence?.minimumRequired!==3||!Number.isFinite(e.eligibilityEvidence?.homeSample)||!Number.isFinite(e.eligibilityEvidence?.awaySample)||Math.min(e.eligibilityEvidence.homeSample,e.eligibilityEvidence.awaySample)>=3)throw Error('historical_exclusion_entry_invalid:'+e.exclusionId);
  const p=JSON.parse(fs.readFileSync(path.join(root,c.file),'utf8')).plans?.[e.plan]?.picks?.[c.pickIndex];
  if(!p||[e.day,e.plan,p.canonicalMatchId||p.matchId,p.market,p.pick].join('|')!==e.source?.fingerprint||p.matchId!==c.matchId||(c.canonicalMatchId&&p.canonicalMatchId!==c.canonicalMatchId)||p.market!==c.market||p.pick!==c.pick||!/^cid_[A-Za-z0-9_]+$/.test(c.identityKey)||(c.canonicalMatchId&&c.identityKey!==c.canonicalMatchId))throw Error('historical_exclusion_exact_row_mismatch:'+e.exclusionId);
  const n=normalizedMarket(p);
  exclusionIds.add(e.exclusionId);planCounts[e.plan]++;
  if(n){const k=[e.day,e.plan,c.identityKey,...n].join('|');if(exclusionKeys.has(k))throw Error('duplicate_historical_exclusion_slot:'+k);exclusionKeys.set(k,e.exclusionId);}
}
if(planCounts.A!==32||planCounts.A2!==26)throw Error('historical_exclusion_count_mismatch');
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
  else if(exclusionKeys.has(key)){reason='historical_minimum_recent_sample';excludedApplied.push(exclusionKeys.get(key));}
  if(reason){rejected[reason]=(rejected[reason]||0)+1;continue;}
  const k=row.plan+'|'+n[0];
  const b=buckets[k]??={wins:0,losses:0};
  b[row.result==='WIN'?'wins':'losses']++;
}
for(const b of Object.values(buckets)){b.settled=b.wins+b.losses;b.hitRate=b.wins/b.settled;}
if(git('rev-parse','HEAD')!==head||git('status','--porcelain','--untracked-files=no'))throw Error('source_drift');
console.log(JSON.stringify({schema:'ai-matchlab.market-selected-plan-a-cohort-diagnostic.v1',head,startDay,endDay,calendarDays:days.length,qualifiedDays:[...qualifiedDays].sort(),buckets,rejected,publicationAuthorized:false,historicalExclusionLedgerApplied:true,ledgerValidatedEntries:exclusionIds.size,excludedApplied,daySummary:result.daySummary},null,2));
