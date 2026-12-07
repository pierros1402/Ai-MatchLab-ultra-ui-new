import { validateMarketSelectedPlanAObservation } from './market-selected-plan-a-observation.js';

const label='Plan A';
const summary=picks=>({picks:picks.length,uniqueMatches:new Set(picks.map(x=>x.canonicalMatchId)).size,settled:0,wins:0,losses:0,voids:0,unresolved:picks.length,hitRate:null});
/** Preview only. Explicit allowlist prevents leaking internal plan names, source scores or audit fields. */
export function projectMarketSelectedPlanAPreview(day,observation,fixtureEnvelope){
  const unavailable={id:'market-selected-plan-a',label,date:day,status:'NOT_AVAILABLE',availability:'not_available',publicationAuthorized:false,count:0,picks:[],summary:summary([])};
  if(!observation)return unavailable;
  try{
    validateMarketSelectedPlanAObservation(observation);
    if(observation.date!==day)return unavailable;
    if(fixtureEnvelope?.ok!==true||fixtureEnvelope.date!==day||!Array.isArray(fixtureEnvelope.fixtures)||fixtureEnvelope.count!==fixtureEnvelope.fixtures.length)return unavailable;
    const byId=new Map();
    for(const f of fixtureEnvelope.fixtures){
      const id=f.canonicalId||f.canonicalMatchId||f.matchId;
      if(typeof id!=='string'||!/^cid_[A-Za-z0-9_]+$/.test(id)||byId.has(id))return unavailable;
      byId.set(id,f);
    }
    const picks=observation.picks.map(p=>{
      const f=byId.get(p.canonicalMatchId);
      if(!f||Date.parse(f.kickoffUtc)!==Date.parse(p.kickoffUtc)||f.leagueSlug!==p.leagueSlug||![f.homeTeam,f.awayTeam,f.leagueName].every(v=>typeof v==='string'&&v.trim()))throw Error('market_plan_a_fixture_display_binding_invalid');
      return {canonicalMatchId:p.canonicalMatchId,matchId:p.canonicalMatchId,market:p.market,pick:p.pick,
      kickoffUtc:p.kickoffUtc,leagueSlug:p.leagueSlug??null,confidence:p.confidence??null,homeTeam:f.homeTeam,awayTeam:f.awayTeam,leagueName:f.leagueName,result:'UNRESOLVED',finalScore:null};});
    return {id:unavailable.id,label,date:day,status:'RESEARCH_ONLY',availability:'available',publicationAuthorized:false,
      analysisComplete:false,count:picks.length,picks,summary:summary(picks)};
  }catch{return unavailable;}
}
