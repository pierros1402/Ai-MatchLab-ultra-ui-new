import {buildMarketSelectedPlanATimePeriod} from './market-selected-plan-a-period.js';
import {buildCommonMatchPlanBTimePeriod} from './common-match-plan-b-period.js';
import {buildShadowPlanCTimePeriod} from './shadow-plan-c-period.js';
import {signature} from './unified-shadow.js';
const plans=[
 ['A','market-selected-plan-a',buildMarketSelectedPlanATimePeriod],
 ['B','common-match-plan-b',buildCommonMatchPlanBTimePeriod],
 ['C','shadow-plan-c',buildShadowPlanCTimePeriod]
];
const markets=['OU25','BTTS','1X2'];
const emptyMarket=()=>({picks:0,uniqueMatches:0,wins:0,losses:0,settled:0,voids:0,unresolved:0,hitRate:null});
function dayMs(day){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day||''))throw Error('abc_report_day_invalid');
 const ms=Date.parse(day+'T00:00:00Z');
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==day)throw Error('abc_report_day_invalid');
 return ms;
}
/** Strict research-only report. All plan results are independently replayed
 * using caller-pinned checkpoints and signed time evidence; never a public gate. */
export function buildThreePlanResearchReport({root,repoRoot,startDay,endDay,anchorsByPlan,authority,expectedRepository}){
 const start=dayMs(startDay),end=dayMs(endDay);
 if(end<start||end-start>3659*86400000||!anchorsByPlan||typeof anchorsByPlan!=='object'||Array.isArray(anchorsByPlan)||Object.keys(anchorsByPlan).some(k=>!['A','B','C'].includes(k)))throw Error('abc_report_scope_invalid');
 const calendarDays=(end-start)/86400000+1;
 const reports=plans.map(([key,id,build])=>{
  try{
   const anchors=anchorsByPlan[key]??[];
   const r=build({root,repoRoot,startDay,endDay,anchors,authority,expectedRepository});
   if(r.id!==id||r.startDay!==startDay||r.endDay!==endDay||r.calendarDays!==calendarDays||r.chronologyRequired!==true||r.publicationAuthorized!==false||r.performanceCertified!==false)throw Error('abc_report_source_scope_invalid');
   const complete=r.status==='RESEARCH_ONLY'&&r.coverageComplete===true&&r.chronologyCoverageComplete===true&&r.chronologyQualifiedDays===calendarDays&&r.acceptedDays===calendarDays&&!!r.summary&&!!r.byMarket;
   return {id,label:'Plan '+key,status:complete?'RESEARCH_ONLY':r.status==='NOT_AVAILABLE'?'NOT_AVAILABLE':'HOLD',coverageComplete:complete,acceptedDays:r.acceptedDays,missingDays:r.missingDays,blockedDays:r.blockedDays,summary:complete?r.summary:null,byMarket:complete?Object.fromEntries(markets.map(m=>[m,r.byMarket[m]??emptyMarket()])):null,days:r.days.map(d=>({...d,summary:complete?d.summary??null:null})),sourceReportSignature:r.reportSignature,publicationAuthorized:false,performanceCertified:false,zeroPicksCertified:false};
  }catch(error){return {id,label:'Plan '+key,status:'HOLD',coverageComplete:false,acceptedDays:0,missingDays:[],blockedDays:[],summary:null,byMarket:null,days:[],sourceReportSignature:null,reason:String(error?.message||error),publicationAuthorized:false,performanceCertified:false,zeroPicksCertified:false};}
 });
 const complete=reports.every(r=>r.coverageComplete);
 const body={schema:'ai-matchlab.three-plan-research-report.v1',startDay,endDay,calendarDays,status:complete?'RESEARCH_ONLY':reports.every(r=>r.status==='NOT_AVAILABLE')?'NOT_AVAILABLE':'HOLD',comparisonAvailable:complete,chronologyRequired:true,authorityKeySha256:authority?.expectedKeySha256??null,repository:expectedRepository??null,publicationAuthorized:false,performanceCertified:false,independentTrustedTimestamp:false,zeroPicksCertified:false,plans:reports};
 return {...body,reportSignature:signature(body)};
}
