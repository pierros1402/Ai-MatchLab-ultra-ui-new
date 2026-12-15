// Read-only rekey evidence. A replacement which is not yet published is NOT
// a merged published duplicate and must not enter the removal authorization.
const clean=v=>typeof v==="string"?v.trim():"";
const id=r=>clean(r?.canonicalId)||clean(r?.matchId);
const providers=["flashscore","espn","sofascore"];
export function observePublishedFixtureRekeys({dayKey,publishedFixtures,currentFixtures}){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)||!Array.isArray(publishedFixtures)||!Array.isArray(currentFixtures)) throw Error("invalid_rekey_inputs");
 const unique=rows=>{
  const map=new Map();
  for(const row of rows){const key=id(row);if(!key||map.has(key))throw Error("invalid_or_duplicate_fixture_identity");map.set(key,row);}
  return map;
 };
 const previous=unique(publishedFixtures),current=unique(currentFixtures);
 const matches=[],unresolved=[];
 for(const [oldId,old] of previous){
  if(current.has(oldId))continue;
  const candidates=currentFixtures.filter(row=>Array.isArray(row.canonicalAliases)&&row.canonicalAliases.includes(oldId));
  const next=candidates[0],newId=id(next);
  const shared=providers.filter(p=>clean(old.providerIds?.[p]));
  const valid=candidates.length===1&&!previous.has(newId)&&old.dayKey===dayKey&&next.dayKey===dayKey&&clean(old.leagueSlug)&&old.leagueSlug===next.leagueSlug&&Number.isFinite(Date.parse(old.kickoffUtc))&&Date.parse(old.kickoffUtc)===Date.parse(next.kickoffUtc)&&!old.hasConflict&&!next.hasConflict&&!old.reconcileMeta?.disagreement&&!next.reconcileMeta?.disagreement&&shared.length>0&&shared.every(p=>clean(old.providerIds[p])===clean(next.providerIds?.[p])&&["home","away"].every(side=>clean(old.providerTeamIds?.[p]?.[side])&&clean(old.providerTeamIds[p][side])===clean(next.providerTeamIds?.[p]?.[side]))&&currentFixtures.filter(r=>clean(r.providerIds?.[p])===clean(old.providerIds[p])).length===1&&publishedFixtures.filter(r=>clean(r.providerIds?.[p])===clean(old.providerIds[p])).length===1)&&!["homeGlobalClubId","awayGlobalClubId"].some(k=>old[k]&&next[k]&&old[k]!==next[k]);
  if(valid)matches.push({oldId,newId,sharedProviders:shared});else unresolved.push(oldId);
 }
 const targets=new Set(matches.map(m=>m.newId));
 if(targets.size!==matches.length)throw Error("non_unique_rekey_target");
 return {dayKey,matches,unresolved,removalAuthorized:false,publicationAuthorized:false};
}
