import {buildThreePlanResearchReport} from './three-plan-research-report.js';
import {readAcceptedMarketSelectedPlanADay} from './market-selected-plan-a-checkpoint-store.js';
import {readAcceptedCommonMatchPlanBDay} from './common-match-plan-b-checkpoint-store.js';
import {readAcceptedShadowPlanCDay} from './shadow-plan-c-checkpoint-store.js';
import {loadMarketSelectedPlanATruth} from './market-selected-plan-a-truth-store.js';
import {signature} from './unified-shadow.js';
const readers=[readAcceptedMarketSelectedPlanADay,readAcceptedCommonMatchPlanBDay,readAcceptedShadowPlanCDay];
const markets=['OU25','BTTS','1X2'];
function summarize(rows){
 const wins=rows.filter(r=>r.result==='WIN').length,losses=rows.filter(r=>r.result==='LOSS').length;
 return {picks:rows.length,uniqueMatches:new Set(rows.map(r=>r.canonicalMatchId)).size,wins,losses,settled:wins+losses,voids:rows.filter(r=>r.result==='VOID').length,unresolved:rows.filter(r=>r.result==='UNRESOLVED').length,hitRate:wins+losses?wins/(wins+losses):null};
}
function parity(rows,summary){
 if(!summary||signature(summarize(rows))!==signature(summary))throw Error('abc_export_statistics_mismatch');
}
/** Canonical research export dataset, not a publication authorization.
 * Replay only chronology-qualified reports. No caller-provided report or rows. */
export function buildThreePlanResearchDataset(options){
 const report=buildThreePlanResearchReport(options);
 const plans=report.plans.map((p,index)=>{
  if(!p.coverageComplete)return {id:p.id,label:p.label,status:p.status,summary:null,byMarket:null,picks:null,sourceReportSignature:p.sourceReportSignature};
  const picks=[],slots=new Set();
  for(const d of p.days){
   const {checkpoint,journal}=readers[index]({root:options.root,repoRoot:options.repoRoot,day:d.day,expectedSignature:d.checkpointSignature});
   if(checkpoint.checkpointSignature!==d.checkpointSignature||journal.reportSignature!==d.journalSignature||journal.status!=='RESEARCH_ONLY'||journal.date!==d.day)throw Error('abc_export_journal_binding_mismatch');
   const truth=loadMarketSelectedPlanATruth({repoRoot:options.repoRoot,head:checkpoint.head,day:d.day});
   const byId=new Map(),ambiguous=new Set();
   for(const f of truth.canonicalFixtures){if(byId.has(f.canonicalId))ambiguous.add(f.canonicalId);else byId.set(f.canonicalId,f);}
   const dayRows=[];
   for(const r of journal.picks){
    const slot=r.canonicalMatchId+'|'+r.market;
    if(slots.has(slot)||!markets.includes(r.market)||!['WIN','LOSS','VOID','UNRESOLVED'].includes(r.result)||r.truthSourceSignature!==truth.sourceSignature)throw Error('abc_export_selection_invalid');
    slots.add(slot);
    const fixture=ambiguous.has(r.canonicalMatchId)?null:byId.get(r.canonicalMatchId);
    if(['WIN','LOSS'].includes(r.result)&&(!fixture||!r.finalScore||r.finalResultProvenance?.verifiedFinalTruth!==true))throw Error('abc_export_verified_result_missing');
    dayRows.push({date:d.day,plan:p.label,canonicalMatchId:r.canonicalMatchId,market:r.market,pick:r.pick,kickoffUtc:r.kickoffUtc,terminalStatus:fixture?.status??null,result:r.result,reason:r.reason??null,finalScore:r.finalScore??null,finalResultProvenance:r.finalResultProvenance??null,observationSignature:r.observationSignature,truthSourceSignature:r.truthSourceSignature,checkpointSignature:d.checkpointSignature,journalSignature:d.journalSignature,timeEvidenceSignature:d.timeEvidenceSignature});
   }
   parity(dayRows,d.summary);
   picks.push(...dayRows);
  }
  parity(picks,p.summary);
  for(const m of markets)parity(picks.filter(r=>r.market===m),p.byMarket[m]);
  return {id:p.id,label:p.label,status:p.status,summary:p.summary,byMarket:p.byMarket,picks,sourceReportSignature:p.sourceReportSignature};
 });
 // Keep different truth heads distinct; do not silently select a conflicting result.
 const matches=new Map();
 for(const p of plans)for(const r of p.picks??[]){
  const body={date:r.date,canonicalMatchId:r.canonicalMatchId,terminalStatus:r.terminalStatus,finalScore:r.finalScore,finalResultProvenance:r.finalResultProvenance,truthSourceSignature:r.truthSourceSignature};
  const key=signature(body);
  if(!matches.has(key))matches.set(key,body);
 }
 const body={schema:'ai-matchlab.three-plan-research-dataset.v1',startDay:report.startDay,endDay:report.endDay,status:report.status,comparisonAvailable:report.comparisonAvailable,publicationAuthorized:false,performanceCertified:false,zeroPicksCertified:false,sourceReportSignature:report.reportSignature,plans,matchResults:[...matches.values()]};
 return {...body,datasetSignature:signature(body)};
}
