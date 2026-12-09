import { execFileSync } from 'node:child_process';
import { signature } from './unified-shadow.js';
import { projectCommonMatchPlanBDay } from './common-match-plan-b-day-journal.js';

const key=row=>[row.canonicalMatchId,row.market].join('|');
const terminal=row=>['WIN','LOSS','VOID'].includes(row.result);
const material=row=>signature({pick:row.pick,kickoffUtc:row.kickoffUtc,result:row.result,finalScore:row.finalScore,finalResultProvenance:row.finalResultProvenance,observationSignature:row.observationSignature});

/** Compare two independently reconstructed, ancestor-bound journal versions.
 * A changed terminal result requires explicit adjudication; never silently
 * substitute either old or new truth into a publishable result. */
export function reconcileCommonMatchPlanBTerminalTruth({repoRoot,day,previousHead,head}){
 if(!/^[a-f0-9]{40}$/.test(previousHead||'')||! /^[a-f0-9]{40}$/.test(head||''))throw Error('common_plan_b_reconciliation_head_invalid');
 execFileSync('git',['-C',repoRoot,'merge-base','--is-ancestor',previousHead,head],{stdio:['ignore','pipe','pipe']});
 const previous=projectCommonMatchPlanBDay({repoRoot,head:previousHead,day});
 const current=projectCommonMatchPlanBDay({repoRoot,head,day});
 const byKey=new Map(current.picks.map(row=>[key(row),row]));
 const conflicts=[];
 for(const old of previous.picks){
  const next=byKey.get(key(old));
  if(!next||old.pick!==next.pick||old.kickoffUtc!==next.kickoffUtc||old.observationSignature!==next.observationSignature||(terminal(old)&&material(old)!==material(next)))conflicts.push({key:key(old),reason:!next?'terminal_selection_missing':'terminal_truth_or_selection_changed',previous:old,current:next??null});
 }
 const hold=previous.status==='HOLD'||current.status==='HOLD'||conflicts.length>0;
 const body={schema:'ai-matchlab.common-match-plan-b-terminal-reconciliation.v1',date:day,previousHead,head,
  status:hold?'HOLD':current.status,publicationAuthorized:false,
  previousReportSignature:previous.reportSignature,currentReportSignature:current.reportSignature,
  conflicts,previousBlocked:previous.blocked,currentBlocked:current.blocked,
  journal:hold?null:current};
 return {...body,reportSignature:signature(body)};
}
