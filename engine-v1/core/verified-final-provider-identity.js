import {resolveResearchCompetition} from '../odds/flashscore-league-map.js';

// Read-only evidence reconciliation. Caller must supply the complete canonical
// and final-result inventories. Never persists an identity or promotes a source.
export function reconcileVerifiedFinalProviderIdentity(c, f, native, universe, finalUniverse){
  const deny=reason=>({ok:false,reason});
  if(!Array.isArray(universe)||!Array.isArray(finalUniverse))return deny('COMPLETE_IDENTITY_INVENTORY_REQUIRED');
  if(!c||!f||!/^cid_[a-zA-Z0-9_]+$/.test(c.canonicalId||'')||!(/^[a-zA-Z0-9]{6,16}$/.test(native)))return deny('INVALID_IDENTITY');
  const t=Date.parse(c.kickoffUtc);
  if(!Number.isFinite(t)||c.status!=='FT'||c.hasConflict===true||f.schema!=='ai-matchlab.verified-final-result.v1'||f.verifiedFinalTruth!==true||f.matchId!==c.canonicalId||f.leagueSlug!==c.leagueSlug||Date.parse(f.kickoffUtc)!==t||f.homeTeam!==c.homeTeam||f.awayTeam!==c.awayTeam)return deny('CANONICAL_FINAL_MISMATCH');
  if(![c.scoreHome,c.scoreAway].every(x=>Number.isSafeInteger(x)&&x>=0)||f.scoreHome!==c.scoreHome||f.scoreAway!==c.scoreAway)return deny('SCORE_MISMATCH');
  if(f.verdict!=='verified_final_result'||f.finalTruthVerdict!=='verified_final_result'||f.verification?.method!=='terminal_score_sources_converged'||f.verification?.checks?.terminalScoresConverged!==true||!Number.isInteger(f.independentSourceCount)||f.independentSourceCount<2||f.verification?.checks?.teamPairMatched!==true||f.verification?.checks?.flashscoreSameDayTeamMatch!==true)return deny('CONVERGENCE_REQUIRED');
  const espn=c.providerIds?.espn;
  if(!/^\d+$/.test(String(espn||''))||c.source!=='espn'||String(c.sourceMatchId)!==String(espn)||c.providerIds?.flashscore&&c.providerIds.flashscore!==native)return deny('CANONICAL_PROVIDER_CONFLICT');
  const sources=Array.isArray(f.sources)?f.sources:[];
  const es=sources.filter(s=>s.provider==='espn'),fl=sources.filter(s=>s.provider==='flashscore');
  if(es.length!==1||fl.length!==1||String(es[0].providerMatchId)!==String(espn)||es[0].canonicalId!==c.canonicalId||fl[0].providerMatchId!==native)return deny('EXACT_SOURCE_ID_REQUIRED');
  if(es[0].home!==c.homeTeam||es[0].away!==c.awayTeam||!fl[0].home||!fl[0].away||fl[0].home===fl[0].away||!fl[0].leaguePath||resolveResearchCompetition(fl[0])!==c.leagueSlug)return deny('SOURCE_COMPETITION_OR_TEAMS_MISMATCH');
  if(![...es,...fl].every(s=>Date.parse(s.kickoffUtc)===t&&s.scoreHome===c.scoreHome&&s.scoreAway===c.scoreAway))return deny('SOURCE_FACT_MISMATCH');
  if(universe.filter(r=>r.canonicalId===c.canonicalId).length!==1||universe.some(r=>r.canonicalId!==c.canonicalId&&(r.providerIds?.flashscore===native||(r.source==='flashscore'&&(r.sourceMatchId||r.sourceId)===native)||String(r.providerIds?.espn||'')===String(espn))))return deny('CANONICAL_IDENTITY_NOT_UNIQUE');
  const claims=finalUniverse.filter(r=>Array.isArray(r.sources)&&r.sources.some(s=>s.provider==='flashscore'&&s.providerMatchId===native));
  if(claims.length!==1||claims[0].matchId!==c.canonicalId)return deny('FINAL_PROVIDER_CLAIM_NOT_UNIQUE');
  return {ok:true,canonicalId:c.canonicalId,providerIds:{...c.providerIds,flashscore:native},evidence:{espn:es[0],flashscore:fl[0]},canonicalTruthUnchanged:true};
}

