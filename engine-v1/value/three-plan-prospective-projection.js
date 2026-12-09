import {validateMarketSelectedPlanAObservation} from './market-selected-plan-a-observation.js';
import {validateCommonMatchPlanBObservation} from './common-match-plan-b.js';
import {validateShadowPlanCObservation} from './shadow-plan-c.js';
import {signature} from './unified-shadow.js';

const labels=['Plan A','Plan B','Plan C'];
const markets=['OU25','BTTS','1X2'];
const validators=[validateMarketSelectedPlanAObservation,validateCommonMatchPlanBObservation,validateShadowPlanCObservation];
const validDay=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const text=v=>typeof v==='string'&&v.trim()&&v.length<=256&&!/[\x00-\x1f\x7f]/.test(v);
const unavailable=(label,status='HOLD')=>({label,status,picks:null,summary:null,byMarket:null,commonMatchCount:null});
const summary=picks=>({picks:picks.length,uniqueMatches:new Set(picks.map(r=>r.canonicalMatchId)).size,wins:0,losses:0,settled:0,voids:0,unresolved:picks.length,hitRate:null});
const scores=(p,i)=>i===0?[p.score]:i===1?p.sourceSelections.map(s=>s.score):['A','A2','B','B2'].filter(k=>Object.hasOwn(p.sourceScores,k)).map(k=>p.sourceScores[k]);

/** Offline presentation candidate only. Validates original shared capture by
 * replaying the existing observation contracts; does not execute models, read
 * results, certify timing/custody, or grant publication. A separate admission
 * must bind the actual immutable bytes before any live API can serve them. */
export function projectThreePlanProspectiveCandidate({day,observations,fixtureEnvelope}={}){
 const finish=(status,plans)=>{const body={schema:'ai-matchlab.three-plan-prospective-candidate.v1',date:validDay(day)?day:null,status,publicationAuthorized:false,performanceCertified:false,zeroPicksCertified:false,independentTrustedTimestamp:false,plans};return {...body,projectionSignature:signature(body)};};
 const held=()=>finish('HOLD',labels.map(label=>unavailable(label)));
 if(!validDay(day)||!Array.isArray(observations)||observations.length!==3)return held();
 if(observations.every(o=>o==null))return finish('NOT_AVAILABLE',labels.map(label=>unavailable(label,'NOT_AVAILABLE')));
 try{
  if(observations.some(o=>o==null))return held();
  const inputs=observations.map((o,i)=>validators[i](o));
  const capture=inputs[0].sourceCaptureSignature;
  if(!hash(capture)||inputs.some(o=>o.date!==day||o.sourceCaptureSignature!==capture||o.generatedAt!==inputs[0].generatedAt))return held();
  if(fixtureEnvelope?.ok!==true||fixtureEnvelope.date!==day||!Array.isArray(fixtureEnvelope.fixtures)||fixtureEnvelope.count!==fixtureEnvelope.fixtures.length)return held();
  const byId=new Map();
  for(const f of fixtureEnvelope.fixtures){
   const id=f.canonicalId||f.canonicalMatchId||f.matchId;
   if(!/^cid_[A-Za-z0-9_]+$/.test(id||'')||byId.has(id))return held();
   byId.set(id,f);
  }
  const bind=(row)=>{
   const f=byId.get(row.canonicalMatchId);
   if(!f||!Number.isFinite(Date.parse(row.kickoffUtc))||Date.parse(f.kickoffUtc)!==Date.parse(row.kickoffUtc)||f.leagueSlug!==row.leagueSlug||![f.homeTeam,f.awayTeam,f.leagueName,row.leagueSlug].every(text))throw Error('prospective_fixture_binding_invalid');
   return f;
  };
  for(const m of inputs[1].matches)bind(m);
  const plans=inputs.map((o,i)=>{
   const seen=new Set();
   const picks=o.picks.map(p=>{
    const f=bind(p),slot=p.canonicalMatchId+'|'+p.market;
    const validSide={OU25:['over','under'],BTTS:['yes','no'],'1X2':['home','draw','away']};
    if(seen.has(slot)||!markets.includes(p.market)||!validSide[p.market].includes(String(p.pick).toLowerCase()))throw Error('prospective_selection_invalid');
    seen.add(slot);
    const modelScores=scores(p,i);
    if(modelScores.length!==(i===0?1:i===1?4:modelScores.length)||modelScores.length===0||modelScores.length>4||(i===2&&![2,4].includes(modelScores.length))||!modelScores.every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1))throw Error('prospective_scores_invalid');
    return {date:day,plan:labels[i],canonicalMatchId:p.canonicalMatchId,market:p.market,pick:p.pick,kickoffUtc:p.kickoffUtc,leagueSlug:p.leagueSlug,leagueName:f.leagueName,homeTeam:f.homeTeam,awayTeam:f.awayTeam,modelScores,modelScoreKind:i===0?'SINGLE_SOURCE':'SEPARATE_SOURCE_SCORES',result:'UNRESOLVED',finalScore:null};
   });
   return {label:labels[i],status:'RESEARCH_ONLY',picks,summary:summary(picks),byMarket:Object.fromEntries(markets.map(m=>[m,summary(picks.filter(r=>r.market===m))])),commonMatchCount:i===1?o.commonMatchCount:null};
  });
  return finish('RESEARCH_CANDIDATE',plans);
 }catch{return held();}
}
