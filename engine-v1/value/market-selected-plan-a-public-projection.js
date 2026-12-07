import { validateMarketSelectedPlanAObservation } from './market-selected-plan-a-observation.js';

const label='Plan A';
const summary=picks=>({picks:picks.length,uniqueMatches:new Set(picks.map(x=>x.canonicalMatchId)).size,settled:0,wins:0,losses:0,voids:0,unresolved:picks.length,hitRate:null});
/** Preview only. Explicit allowlist prevents leaking internal plan names, source scores or audit fields. */
export function projectMarketSelectedPlanAPreview(day,observation){
  const unavailable={id:'market-selected-plan-a',label,date:day,status:'NOT_AVAILABLE',availability:'not_available',publicationAuthorized:false,count:0,picks:[],summary:summary([])};
  if(!observation)return unavailable;
  try{
    validateMarketSelectedPlanAObservation(observation);
    if(observation.date!==day)return unavailable;
    const picks=observation.picks.map(p=>({canonicalMatchId:p.canonicalMatchId,matchId:p.canonicalMatchId,market:p.market,pick:p.pick,
      kickoffUtc:p.kickoffUtc,leagueSlug:p.leagueSlug??null,confidence:p.confidence??null,result:'UNRESOLVED',finalScore:null}));
    return {id:unavailable.id,label,date:day,status:'RESEARCH_ONLY',availability:'available',publicationAuthorized:false,
      analysisComplete:false,count:picks.length,picks,summary:summary(picks)};
  }catch{return unavailable;}
}
