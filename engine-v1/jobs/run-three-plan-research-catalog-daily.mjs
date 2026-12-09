import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {runThreePlanResearchCatalog} from './build-three-plan-research-catalog.mjs';

const validDay=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
export function athensResearchDay(now){
 const date=new Date(now);
 if(!Number.isFinite(date.getTime()))throw Error('abc_daily_clock_invalid');
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Athens',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date).map(x=>[x.type,x.value]));
 return p.year+'-'+p.month+'-'+p.day;
}
/** Scheduler entry point, not a scheduler installation or publication grant.
 * Default-off, fixed prospective start day, completed Athens days only.
 * Never mutate active catalog pointers or silently omit missing days. */
export function runThreePlanResearchCatalogDaily({env=process.env,clock=()=>new Date(),run=runThreePlanResearchCatalog}={}){
 const hold=reason=>({status:'HOLD',reason,publicationAuthorized:false});
 if(env.AIML_THREE_PLAN_CATALOG_DAILY_ENABLED!=='1')return {status:'DISABLED',publicationAuthorized:false};
 if(['AIML_THREE_PLAN_CATALOG_PRODUCER_ENABLED','AIML_THREE_PLAN_CATALOG_MATERIALIZE_ENABLED','AIML_THREE_PLAN_CATALOG_SCHEDULED_ENABLED'].some(k=>env[k]!=='1'))return hold('daily_authority_incomplete');
 const from=env.AIML_THREE_PLAN_CATALOG_START_DAY;
 if(!validDay(from))return hold('daily_start_day_required');
 const today=athensResearchDay(clock());
 const to=new Date(Date.parse(today+'T00:00:00Z')-86400000).toISOString().slice(0,10);
 if(from>to)return {status:'NOT_DUE',from,to,publicationAuthorized:false};
 if(Date.parse(to)-Date.parse(from)>365*86400000)return hold('daily_range_limit_reached');
 const result=run({args:['scheduled',from,to],env});
 if(!result||result.publicationAuthorized!==false||!['HOLD','RESEARCH_CANDIDATE_MATERIALIZED','UNCHANGED'].includes(result.status))return hold('daily_result_invalid');
 return {...result,from,to,operationalDay:today,publicationAuthorized:false};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  if(process.argv.length!==2)throw Error('abc_daily_arguments_forbidden');
  const r=runThreePlanResearchCatalogDaily();
  console.log(JSON.stringify(r));
  if(r.status==='HOLD')process.exitCode=2;
 }catch(error){
  console.error(JSON.stringify({status:'HOLD',reason:String(error?.message||error),publicationAuthorized:false}));
  process.exitCode=1;
 }
}
