import { readAcceptedMarketSelectedPlanADay } from './market-selected-plan-a-checkpoint-store.js';
import { signature } from './unified-shadow.js';
import { verifyMarketSelectedPlanATimeCheckpoint } from './market-selected-plan-a-time-checkpoint.js';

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
 return buildPeriod({root,repoRoot,startDay,endDay,anchors,strictTime:false});
}
/** Strict chronology-bound research report; never grants publication or performance certification. */
export function buildMarketSelectedPlanATimePeriod({root,repoRoot,startDay,endDay,anchors,authority,expectedRepository}){
 return buildPeriod({root,repoRoot,startDay,endDay,anchors,strictTime:true,authority,expectedRepository});
}
function buildPeriod({root,repoRoot,startDay,endDay,anchors,strictTime,authority,expectedRepository}){
 const start=dateMs(startDay),end=dateMs(endDay);
 if(end<start||end-start>3659*86400000||!Array.isArray(anchors))throw Error('market_plan_a_period_scope_invalid');
 const pins=new Map();
 for(const a of anchors){
  const ms=dateMs(a?.day);
  if(ms<start||ms>end||pins.has(a.day)||! /^[a-f0-9]{64}$/.test(a.expectedSignature||''))throw Error('market_plan_a_period_anchor_invalid');
  pins.set(a.day,a);
 }
 const rows=[],days=[],blocked=[],missing=[],identities=new Set();
 for(let ms=start;ms<=end;ms+=86400000){
  const day=new Date(ms).toISOString().slice(0,10);
  if(!pins.has(day)){missing.push(day);days.push({day,status:'NOT_AVAILABLE'});continue;}
  try{
   const anchor=pins.get(day);
   const {checkpoint,journal}=readAcceptedMarketSelectedPlanADay({root,repoRoot,day,expectedSignature:anchor.expectedSignature});
   let timeProof=null;
   if(strictTime){
    timeProof=verifyMarketSelectedPlanATimeCheckpoint({root,repoRoot,day,expectedSignature:anchor.expectedSignature,authority,expectedRepository,receipts:anchor.receipts});
    if(timeProof.status!=='PINNED_TIME_EVIDENCE_REPLAYED'||timeProof.checkpointSignature!==checkpoint.checkpointSignature||timeProof.journalSignature!==journal.reportSignature||timeProof.head!==checkpoint.head)throw Error(timeProof.reason||'market_plan_a_period_time_binding_invalid');
   }
   const local=new Set();
   for(const p of journal.picks){
    const key=p.canonicalMatchId+'|'+p.market;
    if(!markets.includes(p.market)||!['WIN','LOSS','VOID','UNRESOLVED'].includes(p.result)||identities.has(key)||local.has(key))throw Error('market_plan_a_period_duplicate_or_invalid_selection');
    local.add(key);
   }
   for(const key of local)identities.add(key);
   rows.push(...journal.picks.map(p=>({...p,date:day})));
   days.push({day,status:'RESEARCH_ONLY',checkpointSignature:checkpoint.checkpointSignature,journalSignature:journal.reportSignature,summary:journal.summary,...(strictTime?{timeEvidenceSignature:timeProof.evidenceSignature}:{})});
  }catch(error){blocked.push({day,reason:String(error?.message||error)});days.push({day,status:'HOLD'});}
 }
 const valid=blocked.length===0;
 const complete=valid&&missing.length===0;
 const statsAvailable=valid&&(!strictTime||complete);
 const body={schema:'ai-matchlab.market-selected-plan-a-period.v1',id:'market-selected-plan-a',label:'Plan A',startDay,endDay,
  status:!valid||(strictTime&&!complete&&pins.size)?'HOLD':pins.size?'RESEARCH_ONLY':'NOT_AVAILABLE',publicationAuthorized:false,performanceCertified:false,
  calendarDays:days.length,acceptedDays:days.filter(d=>d.status==='RESEARCH_ONLY').length,missingDays:missing,blockedDays:blocked,
  coverageComplete:complete,summary:statsAvailable?summarize(rows):null,
  byMarket:statsAvailable?Object.fromEntries(markets.map(m=>[m,summarize(rows.filter(p=>p.market===m))])):null,days,
  ...(strictTime?{chronologyRequired:true,chronologyCoverageComplete:complete,chronologyQualifiedDays:days.filter(d=>d.timeEvidenceSignature).length,authorityKeySha256:authority?.expectedKeySha256??null,repository:expectedRepository??null}:{})};
 return {...body,reportSignature:signature(body)};
}
