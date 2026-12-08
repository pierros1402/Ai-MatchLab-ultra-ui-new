import {execFileSync} from 'node:child_process';
import {validateMarketSelectedPlanAObservation} from './market-selected-plan-a-observation.js';
import {validateCommonMatchPlanBObservation} from './common-match-plan-b.js';
import {validateShadowPlanCObservation} from './shadow-plan-c.js';
import {buildThreePlanResearchReport} from './three-plan-research-report.js';
import {readAcceptedMarketSelectedPlanADay} from './market-selected-plan-a-checkpoint-store.js';
import {readAcceptedCommonMatchPlanBDay} from './common-match-plan-b-checkpoint-store.js';
import {readAcceptedShadowPlanCDay} from './shadow-plan-c-checkpoint-store.js';
import {loadMarketSelectedPlanATruth} from './market-selected-plan-a-truth-store.js';
import {signature} from './unified-shadow.js';
const readers=[readAcceptedMarketSelectedPlanADay,readAcceptedCommonMatchPlanBDay,readAcceptedShadowPlanCDay];
const markets=['OU25','BTTS','1X2'];
const validators=[validateMarketSelectedPlanAObservation,validateCommonMatchPlanBObservation,validateShadowPlanCObservation];
const name=v=>typeof v==='string'&&v.trim()?v.trim():null;
function capturedDisplay({repoRoot,head,day,id,index,row,cache}){
 const sig=row.observationSignature;
 if(!/^[a-f0-9]{64}$/.test(sig||''))throw Error('abc_export_observation_invalid');
 if(!cache.has(sig)){
  const rel='data/'+id+'-candidates/'+day+'/'+sig+'.json';
  const bytes=execFileSync('git',['-C',repoRoot,'show',head+':'+rel],{maxBuffer:64*1024*1024});
  const o=validators[index](JSON.parse(bytes.toString('utf8')));
  if(o.observationSignature!==sig||o.date!==day)throw Error('abc_export_observation_binding_invalid');
  cache.set(sig,o);
 }
 const selected=cache.get(sig).picks.filter(p=>p.canonicalMatchId===row.canonicalMatchId&&p.market===row.market&&p.pick===row.pick&&p.kickoffUtc===row.kickoffUtc);
 if(selected.length!==1)throw Error('abc_export_display_selection_invalid');
 const p=selected[0];
 const valid=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1;
 const scores=index===0?[p.score]:index===1?p.sourceSelections.map(s=>s.score):Object.values(p.sourceScores);
 if(!scores.length||!scores.every(valid))throw Error('abc_export_display_score_invalid');
 return {leagueSlug:name(p.leagueSlug),modelScores:scores,modelScoreKind:index===0?'SINGLE_SOURCE':'SEPARATE_SOURCE_SCORES'};
}
function summarize(rows){
 const wins=rows.filter(r=>r.result==='WIN').length,losses=rows.filter(r=>r.result==='LOSS').length;
 return {picks:rows.length,uniqueMatches:new Set(rows.map(r=>r.canonicalMatchId)).size,wins,losses,settled:wins+losses,voids:rows.filter(r=>r.result==='VOID').length,unresolved:rows.filter(r=>r.result==='UNRESOLVED').length,hitRate:wins+losses?wins/(wins+losses):null};
}
function parity(rows,summary){
 if(!summary||signature(summarize(rows))!==signature(summary))throw Error('abc_export_statistics_mismatch');
}
/** Exact common committed truth per day, including genuine zero-pick days. */
export function assessThreePlanCommonTruth(plans){
 if(plans.length!==3||!plans.every(p=>p.status==='RESEARCH_ONLY'&&Array.isArray(p.daily)))return {status:'HOLD',reason:'plan_coverage_incomplete'};
 const dates=plans[0].daily.map(d=>d.date);
 if(!dates.length||plans.some(p=>p.daily.length!==dates.length))return {status:'HOLD',reason:'truth_coverage_incomplete'};
 for(let i=0;i<dates.length;i++){
  const rows=plans.map(p=>p.daily[i]);
  if(rows.some(r=>r.date!==dates[i]||! /^[a-f0-9]{40}$/.test(r.truthHead||'')||! /^[a-f0-9]{64}$/.test(r.truthSourceSignature||'')))return {status:'HOLD',reason:'truth_binding_missing'};
  if(new Set(rows.map(r=>r.truthHead+'|'+r.truthSourceSignature)).size!==1)return {status:'HOLD',reason:'truth_binding_conflict'};
 }
 return {status:'COMMON_TRUTH',reason:null};
}
/** Canonical research export dataset, not a publication authorization.
 * Replay only chronology-qualified reports. No caller-provided report or rows. */
export function buildThreePlanResearchDataset(options){
 const report=buildThreePlanResearchReport(options);
 const plans=report.plans.map((p,index)=>{
  if(!p.coverageComplete)return {id:p.id,label:p.label,status:p.status,summary:null,byMarket:null,picks:null,daily:null,sourceReportSignature:p.sourceReportSignature};
  const picks=[],daily=[],slots=new Set();
  for(const d of p.days){
   const {checkpoint,journal}=readers[index]({root:options.root,repoRoot:options.repoRoot,day:d.day,expectedSignature:d.checkpointSignature});
   if(checkpoint.checkpointSignature!==d.checkpointSignature||journal.reportSignature!==d.journalSignature||journal.status!=='RESEARCH_ONLY'||journal.date!==d.day)throw Error('abc_export_journal_binding_mismatch');
   const truth=loadMarketSelectedPlanATruth({repoRoot:options.repoRoot,head:checkpoint.head,day:d.day});
   const byId=new Map(),ambiguous=new Set();
   for(const f of truth.canonicalFixtures){if(byId.has(f.canonicalId))ambiguous.add(f.canonicalId);else byId.set(f.canonicalId,f);}
   const dayRows=[],captureCache=new Map();
   for(const r of journal.picks){
    const slot=r.canonicalMatchId+'|'+r.market;
    if(slots.has(slot)||!markets.includes(r.market)||!['WIN','LOSS','VOID','UNRESOLVED'].includes(r.result)||r.truthSourceSignature!==truth.sourceSignature)throw Error('abc_export_selection_invalid');
    slots.add(slot);
    const fixture=ambiguous.has(r.canonicalMatchId)?null:byId.get(r.canonicalMatchId);
    if(['WIN','LOSS'].includes(r.result)&&(!fixture||!r.finalScore||r.finalResultProvenance?.verifiedFinalTruth!==true))throw Error('abc_export_verified_result_missing');
    const display=capturedDisplay({repoRoot:options.repoRoot,head:checkpoint.head,day:d.day,id:p.id,index,row:r,cache:captureCache});
    const bound=fixture&&Date.parse(fixture.kickoffUtc)===Date.parse(r.kickoffUtc)?fixture:null;
    const homeTeam=name(bound?.homeTeam?.name)??name(bound?.homeTeam)??name(bound?.home?.name)??name(bound?.home);
    const awayTeam=name(bound?.awayTeam?.name)??name(bound?.awayTeam)??name(bound?.away?.name)??name(bound?.away);
    dayRows.push({homeTeam,awayTeam,leagueSlug:display.leagueSlug,modelScores:display.modelScores,modelScoreKind:display.modelScoreKind,date:d.day,plan:p.label,canonicalMatchId:r.canonicalMatchId,market:r.market,pick:r.pick,kickoffUtc:r.kickoffUtc,terminalStatus:fixture?.status??null,result:r.result,reason:r.reason??null,finalScore:r.finalScore??null,finalResultProvenance:r.finalResultProvenance??null,observationSignature:r.observationSignature,truthSourceSignature:r.truthSourceSignature,checkpointSignature:d.checkpointSignature,journalSignature:d.journalSignature,timeEvidenceSignature:d.timeEvidenceSignature});
   }
   parity(dayRows,d.summary);
   daily.push({date:d.day,truthHead:truth.head,truthSourceSignature:truth.sourceSignature,summary:summarize(dayRows),byMarket:Object.fromEntries(markets.map(m=>[m,summarize(dayRows.filter(r=>r.market===m))]))});
   picks.push(...dayRows);
  }
  parity(picks,p.summary);
  for(const m of markets)parity(picks.filter(r=>r.market===m),p.byMarket[m]);
  return {id:p.id,label:p.label,status:p.status,summary:p.summary,byMarket:p.byMarket,picks,daily,sourceReportSignature:p.sourceReportSignature};
 });
 // Keep different truth heads distinct; do not silently select a conflicting result.
 const matches=new Map();
 for(const p of plans)for(const r of p.picks??[]){
  const body={date:r.date,canonicalMatchId:r.canonicalMatchId,terminalStatus:r.terminalStatus,finalScore:r.finalScore,finalResultProvenance:r.finalResultProvenance,truthSourceSignature:r.truthSourceSignature};
  const key=signature(body);
  if(!matches.has(key))matches.set(key,body);
 }
 const commonTruth=assessThreePlanCommonTruth(plans);
 const body={schema:'ai-matchlab.three-plan-research-dataset.v1',startDay:report.startDay,endDay:report.endDay,status:report.status==='NOT_AVAILABLE'?'NOT_AVAILABLE':commonTruth.status==='COMMON_TRUTH'?'RESEARCH_ONLY':'HOLD',comparisonAvailable:commonTruth.status==='COMMON_TRUTH',commonTruth,publicationAuthorized:false,performanceCertified:false,zeroPicksCertified:false,sourceReportSignature:report.reportSignature,plans,matchResults:[...matches.values()]};
 return {...body,datasetSignature:signature(body)};
}
