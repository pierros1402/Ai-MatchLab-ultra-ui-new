import {observePublishedFixtureRekeys} from "./published-fixture-rekey-evidence.mjs";

// Retain published primary identity while preserving the enriched source row.
// No name-only match, no cross-day move, no change to score/status/provider IDs.
// Membership gate must still adjudicate the returned rows before persistence.
export function retainPublishedFixtureIdentity({dayKey,publishedFixtures,currentFixtures}){
 const evidence=observePublishedFixtureRekeys({dayKey,publishedFixtures,currentFixtures});
 const mapping=new Map(evidence.matches.map(m=>[m.newId,m.oldId]));
 const rows=currentFixtures.map(row=>{
  const newId=row.canonicalId||row.matchId;
  const oldId=mapping.get(newId);
  if(!oldId)return row;
  const aliases=[...new Set([...(row.canonicalAliases||[]),newId])].filter(x=>x!==oldId).sort();
  return {...row,canonicalId:oldId,matchId:oldId,canonicalAliases:aliases};
 });
 const ids=rows.map(r=>r.canonicalId||r.matchId);
 if(new Set(ids).size!==ids.length)throw Error("retained_published_identity_collision");
 return {rows,retained:evidence.matches,unresolved:evidence.unresolved};
}
