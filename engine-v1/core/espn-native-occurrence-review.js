// Read-only cross-date membership proposal. A source outage, absence or name
// resemblance never authorizes removal. No persisted snapshot is changed here.
export function reviewEspnNativeOccurrence(rows, observations, {nowMs, completeSourceWindow=false}={}) {
  const hold=reason=>({status:'HOLD',reason,retained:null,superseded:[],productionWrite:false});
  if(!Number.isFinite(nowMs)||!completeSourceWindow)return hold('SOURCE_WINDOW_INCOMPLETE');
  if(!Array.isArray(rows)||rows.length<2||new Set(rows.map(r=>r.dayKey)).size<2)return hold('CROSS_DATE_DUPLICATE_REQUIRED');
  const first=rows[0],id=first.providerIds?.espn,league=first.leagueSlug;
  const sides=first.providerTeamIds?.espn;
  if(!/^\d+$/.test(id||'')||!/^\d+$/.test(sides?.home||'')||!/^\d+$/.test(sides?.away||'')||sides.home===sides.away)return hold('EXACT_NATIVE_IDS_REQUIRED');
  if(new Set(rows.map(r=>r.canonicalId)).size!==rows.length)return hold('CANONICAL_IDS_NOT_UNIQUE');
  if(rows.some(r=>r.providerIds?.espn!==id||r.leagueSlug!==league||r.providerTeamIds?.espn?.home!==sides.home||r.providerTeamIds?.espn?.away!==sides.away
      ||Object.keys(r.providerIds||{}).some(p=>p!=='espn')||r.hasConflict===true))return hold('CANONICAL_NATIVE_BINDING_CONFLICT');
  if(rows.some(r=>r.status!=='PRE'||!(Date.parse(r.kickoffUtc)>nowMs)))return hold('STARTED_OR_NON_PREMATCH_MEMBER');
  const matches=(observations||[]).filter(o=>o.providerId===id);
  if(!matches.length)return hold('NATIVE_EVENT_NOT_OBSERVED');
  if(matches.some(o=>o.leagueSlug!==league||o.homeId!==sides.home||o.awayId!==sides.away||o.state!=='pre'||o.completed!==false||!(Date.parse(o.kickoffUtc)>nowMs)))return hold('SOURCE_NATIVE_BINDING_OR_STATUS_CONFLICT');
  const millis=[...new Set(matches.map(o=>Date.parse(o.kickoffUtc)))];
  if(millis.length!==1)return hold('SOURCE_KICKOFF_CONFLICT');
  const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Athens',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(millis[0]));
  const retained=rows.filter(r=>Date.parse(r.kickoffUtc)===millis[0]&&r.dayKey===date);
  if(retained.length!==1)return hold('SOURCE_KICKOFF_NOT_UNIQUE_CANONICAL_MEMBER');
  return {status:'EXACT_SUPERSESSION_PROPOSED',reason:'SAME_ESPN_EVENT_ORDERED_SIDES_AND_UNIQUE_CURRENT_KICKOFF',
    retained:retained[0].canonicalId,superseded:rows.filter(r=>r!==retained[0]).map(r=>r.canonicalId),sourceKickoffUtc:new Date(millis[0]).toISOString(),productionWrite:false};
}
