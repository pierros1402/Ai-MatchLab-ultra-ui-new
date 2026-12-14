// Read-only classification of native event occurrences across the complete
// canonical and final inventories. No selection by latest date or score alone.
export function classifyHistoricalOccurrence({native,observations,canonicalRows,finalRows}) {
  const result={status:'HOLD',reason:null,playedCandidateIds:[],priorOccurrenceIds:[],explicitSupersession:false,selectedCanonicalId:null,canonicalWrites:0,applicationAuthorized:false};
  const deny=reason=>({...result,reason});
  if(!/^[A-Za-z0-9]{6,16}$/.test(native||'')||![observations,canonicalRows,finalRows].every(Array.isArray))return deny('INVALID_OCCURRENCE_INPUT');
  const ids=c=>[c.providerIds?.flashscore,c.source==='flashscore'?(c.sourceMatchId||c.sourceId):null].filter(Boolean);
  const cs=canonicalRows.filter(c=>ids(c).includes(native));
  const finalId=f=>f.matchId||f.canonicalId;
  const claims=finalRows.filter(f=>cs.some(c=>c.canonicalId===finalId(f))||f.sources?.some(s=>s.provider==='flashscore'&&s.providerMatchId===native));
  const time=x=>Date.parse(x);
  const valid=r=>r&&r.providerMatchId===native&&typeof r.leagueSlug==='string'&&r.leagueSlug.length>0&&Number.isFinite(time(r.kickoffUtc))&&typeof r.home==='string'&&r.home.length>0&&typeof r.away==='string'&&r.away.length>0&&r.home!==r.away&&[r.homeProviderTeamId,r.awayProviderTeamId].every(v=>/^[A-Za-z0-9]{6,16}$/.test(v||''))&&r.homeProviderTeamId!==r.awayProviderTeamId&&[r.scoreHome,r.scoreAway].every(v=>Number.isSafeInteger(v)&&v>=0);
  if(!observations.length)return deny('PINNED_SOURCE_OBSERVATION_MISSING');
  if(!observations.every(o=>valid(o.row)))return deny('INVALID_SOURCE_OBSERVATION');
  const signature=r=>JSON.stringify([r.leagueSlug,time(r.kickoffUtc),r.home,r.away,r.homeProviderTeamId,r.awayProviderTeamId,r.scoreHome,r.scoreAway,r.status]);
  if(new Set(observations.map(o=>signature(o.row))).size!==1)return deny('SOURCE_OBSERVATION_CONFLICT');
  if(cs.some(c=>ids(c).some(id=>id!==native)||!/^cid_[A-Za-z0-9_]+$/.test(c.canonicalId||'')||!Number.isFinite(time(c.kickoffUtc))))return deny('INVALID_CANONICAL_NATIVE_CLAIM');
  if(new Set(cs.map(c=>c.canonicalId)).size!==cs.length||cs.some(c=>canonicalRows.filter(x=>x.canonicalId===c.canonicalId).length!==1))return deny('DUPLICATE_CANONICAL_ID');
  const o=observations[0].row;
  const played=cs.filter(c=>c.status==='FT'&&c.hasConflict!==true&&c.leagueSlug===o.leagueSlug&&time(c.kickoffUtc)===time(o.kickoffUtc)&&c.homeTeam===o.home&&c.awayTeam===o.away&&c.scoreHome===o.scoreHome&&c.scoreAway===o.scoreAway);
  const prior=cs.filter(c=>!played.includes(c));
  result.playedCandidateIds=played.map(c=>c.canonicalId);
  result.priorOccurrenceIds=prior.map(c=>c.canonicalId);
  if(cs.length!==1&&played.length!==1)return deny(cs.length?'CANONICAL_NATIVE_CLAIM_NOT_UNIQUE':'CANONICAL_NATIVE_CLAIM_MISSING');
  const candidate=played[0];
  const supersession=Boolean(candidate&&prior.length&&prior.every(c=>{
    const p=c.statusCorrection?.providerEvidence;
    return c.status==='STATUS_POSTPONED'&&c.hasConflict!==true&&c.scoreHome===null&&c.scoreAway===null&&c.leagueSlug===candidate.leagueSlug&&c.homeTeam===candidate.homeTeam&&c.awayTeam===candidate.awayTeam&&time(c.kickoffUtc)<time(candidate.kickoffUtc)&&c.statusCorrection?.schema==='ai-matchlab.cross-day-verified-final-supersession.v1'&&p?.providerMatchId===native&&p.supersededCanonicalId===c.canonicalId&&p.evidenceCanonicalId===candidate.canonicalId&&time(p.evidenceKickoffUtc)===time(candidate.kickoffUtc)&&p.verifiedFinalTruth===true&&p.verifiedFinalScoreHome===candidate.scoreHome&&p.verifiedFinalScoreAway===candidate.scoreAway&&!finalRows.some(f=>finalId(f)===c.canonicalId);
  }));
  result.explicitSupersession=supersession;
  if(cs.length>1&&!supersession)return deny(prior.some(c=>c.status==='FT')?'MULTIPLE_PLAYED_CLAIMS':prior.some(c=>c.status==='STATUS_SCHEDULED'||c.status==='SCHEDULED')?'PRIOR_SCHEDULED_OCCURRENCE_UNPROVEN':'EXPLICIT_SUPERSESSION_REQUIRED');
  const selected=cs.length===1?cs[0]:candidate;
  result.selectedCanonicalId=selected.canonicalId;
  if(claims.length!==1||finalId(claims[0])!==selected.canonicalId)return deny(claims.length?'FINAL_CLAIM_NOT_UNIQUE':'FINAL_CLAIM_MISSING');
  return {...result,status:'READY_FOR_EXISTING_FINAL_VALIDATOR',reason:null,observed:o,canonical:selected,final:claims[0]};
}
