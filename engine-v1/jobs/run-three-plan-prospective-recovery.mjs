import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildProspectiveArtifact} from './build-three-plan-prospective-artifact.mjs';
import {athensResearchDay} from './run-three-plan-research-catalog-daily.mjs';

const dayValid=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const shift=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const hold=reason=>({status:'HOLD',reason,publicationAuthorized:false});
/** Bounded recovery batch. Today is attempted first, then a rotating slice of
 * historical days. A failed day cannot block independent days. The caller
 * supplies a durable rotation cursor; no active pointer or scheduler changes.
 * Replays rely on the content-addressed producer, not an in-memory success flag. */
export function runProspectiveRecovery({env=process.env,clock=()=>new Date(),build=buildProspectiveArtifact}={}){
 if(env.AIML_THREE_PLAN_PROSPECTIVE_RECOVERY_ENABLED!=='1')return {status:'DISABLED',publicationAuthorized:false};
 if(env.AIML_THREE_PLAN_PROSPECTIVE_PRODUCER_ENABLED!=='1'||env.AIML_THREE_PLAN_PROSPECTIVE_MATERIALIZE_ENABLED!=='1')return hold('authority_incomplete');
 const start=env.AIML_THREE_PLAN_PROSPECTIVE_START_DAY;
 const cursor=env.AIML_THREE_PLAN_PROSPECTIVE_RECOVERY_CURSOR??start;
 if(!dayValid(start)||!dayValid(cursor)||cursor<start)return hold('invalid_start_or_cursor');
 let today;try{today=athensResearchDay(clock());}catch{return hold('invalid_clock');}
 if(today<start)return {status:'NOT_DUE',operationalDay:today,publicationAuthorized:false};
 const limitText=env.AIML_THREE_PLAN_PROSPECTIVE_RECOVERY_LIMIT??'7';
 if(!/^[1-9][0-9]?$/.test(limitText)||Number(limitText)>14)return hold('invalid_batch_limit');
 const historicalDays=(Date.parse(today)-Date.parse(start))/86400000;
 const n=Math.min(Number(limitText),historicalDays),days=[today];
 let current=cursor>=today?start:cursor;
 for(let i=0;i<n;i++){days.push(current);current=shift(current,1);if(current>=today)current=start;}
 const results=[];
 for(const day of days){
  try{
   const r=build({repoRoot:env.AIML_THREE_PLAN_PROSPECTIVE_REPO_ROOT,head:env.AIML_THREE_PLAN_PROSPECTIVE_HEAD,day,outputBase:env.AIML_THREE_PLAN_PROSPECTIVE_OUTPUT_BASE,materialize:true});
   const valid=r?.publicationAuthorized===false&&(['MATERIALIZED','UNCHANGED'].includes(r.status)?r.day===day&&r.head===env.AIML_THREE_PLAN_PROSPECTIVE_HEAD&&typeof r.file==='string'&&/^[a-f0-9]{64}$/.test(r.sha256||''):r.status==='HOLD');
   results.push(valid?{...r,day}:{...hold('invalid_producer_result'),day});
  }catch{results.push({...hold('producer_exception'),day});}
 }
 return {status:results.some(r=>r.status==='HOLD')?'HOLD':'RECOVERY_BATCH_VERIFIED',operationalDay:today,nextCursor:current,historicalDays,deferredHistoricalDays:historicalDays-n,results,publicationAuthorized:false};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const r=runProspectiveRecovery();console.log(JSON.stringify(r));if(r.status==='HOLD')process.exitCode=2;
}
