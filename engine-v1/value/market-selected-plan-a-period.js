import { readAcceptedMarketSelectedPlanADay } from './market-selected-plan-a-checkpoint-store.js';
import { signature } from './unified-shadow.js';

const markets=['OU25','BTTS','1X2'];
function dateMs(day){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day||''))throw Error('market_plan_a_period_date_invalid');
 const ms=Date.parse(day+'T00:00:00Z');
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==day)throw Error('market_plan_a_period_date_invalid');
 return ms;
}
function summarize(rows){
 const wins=rows.filter(r=>r.result==='WIN').length,losses=rows.filter(r=>r.result==='LOSS').length;
 return {picks:rows.length,uniqueMatches:new Set(rows.map(r=>r.canonicalMatchId)).size,wins,losses,settled:wins+losses,voids:rows.filter(r=>r.result==='VOID').length,unresolved:rows.filter(r=>r.result==='UNRESOLVED').length,hitRate:wins+losses?wins/(wins+losses):null};
}
/** Explicit calendar denominator and externally pinned accepted checkpoint per day.
 * Missing days are never represented as zero-pick certified days. */
export function buildMarketSelectedPlanAPeriod({root,repoRoot,startDay,endDay,anchors}){
 const start=dateMs(startDay),end=dateMs(endDay);
 if(end<start||end-start>3659*86400000||!Array.isArray(anchors))throw Error('market_plan_a_period_scope_invalid');
 const pins=new Map();
 for(const a of anchors){
  const ms=dateMs(a?.day);
  if(ms<start||ms>end||pins.has(a.day)||! /^[a-f0-9]{64}$/.test(a.expectedSignature||''))throw Error('market_plan_a_period_anchor_invalid');
  pins.set(a.day,a.expectedSignature);
 }
 const rows=[],days=[],blocked=[],missing=[],identities=new Set();
 for(let ms=start;ms<=end;ms+=86400000){
  const day=new Date(ms).toISOString().slice(0,10);
  if(!pins.has(day)){missing.push(day);days.push({day,status:'NOT_AVAILABLE'});continue;}
  try{
   const {checkpoint,journal}=readAcceptedMarketSelectedPlanADay({root,repoRoot,day,expectedSignature:pins.get(day)});
   const local=new Set();
   for(const p of journal.picks){
    const key=p.canonicalMatchId+'|'+p.market;
    if(!markets.includes(p.market)||!['WIN','LOSS','VOID','UNRESOLVED'].includes(p.result)||identities.has(key)||local.has(key))throw Error('market_plan_a_period_duplicate_or_invalid_selection');
    local.add(key);
   }
   for(const key of local)identities.add(key);
   rows.push(...journal.picks.map(p=>({...p,date:day})));
   days.push({day,status:'RESEARCH_ONLY',checkpointSignature:checkpoint.checkpointSignature,journalSignature:journal.reportSignature,summary:journal.summary});
  }catch(error){blocked.push({day,reason:String(error?.message||error)});days.push({day,status:'HOLD'});}
 }
 const valid=blocked.length===0;
 const body={schema:'ai-matchlab.market-selected-plan-a-period.v1',id:'market-selected-plan-a',label:'Plan A',startDay,endDay,
  status:!valid?'HOLD':pins.size?'RESEARCH_ONLY':'NOT_AVAILABLE',publicationAuthorized:false,performanceCertified:false,
  calendarDays:days.length,acceptedDays:days.filter(d=>d.status==='RESEARCH_ONLY').length,missingDays:missing,blockedDays:blocked,
  coverageComplete:valid&&missing.length===0,summary:valid?summarize(rows):null,
  byMarket:valid?Object.fromEntries(markets.map(m=>[m,summarize(rows.filter(p=>p.market===m))])):null,days};
 return {...body,reportSignature:signature(body)};
}
