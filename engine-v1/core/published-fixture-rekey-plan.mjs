import {observePublishedFixtureRekeys} from "./published-fixture-rekey-evidence.mjs";

// A pure migration plan, never an authorization. All old references must be
// inventoried before any production change, including signed Value artifacts.
export function planPublishedFixtureRekeys({dayKey,publishedFixtures,currentFixtures,publishedDetailIds}){
 if(!Array.isArray(publishedDetailIds)||publishedDetailIds.some(x=>typeof x!=="string"||!x.trim())||new Set(publishedDetailIds).size!==publishedDetailIds.length) throw Error("invalid_published_detail_inventory");
 const evidence=observePublishedFixtureRekeys({dayKey,publishedFixtures,currentFixtures});
 const details=new Set(publishedDetailIds);
 const blockers=evidence.unresolved.map(id=>({id,reason:"unresolved_identity"}));
 const actions=[];
 const prior=new Map(publishedFixtures.map(r=>[r.canonicalId||r.matchId,r]));
 const current=new Map(currentFixtures.map(r=>[r.canonicalId||r.matchId,r]));
 for(const m of evidence.matches){
  const old=prior.get(m.oldId),next=current.get(m.newId);
  if(!details.has(m.oldId)||details.has(m.newId)){blockers.push({id:m.oldId,reason:"detail_inventory_conflict"});continue;}
  // Do not infer settlement equivalence or permit a terminal downgrade.
  const scheduled=r=>["PRE","SCHEDULED","STATUS_SCHEDULED","STATUS_PRE"].includes(String(r.status||"").toUpperCase())&&!r.isDisplayFinal&&!r.isDisplayLive&&(!r.operationalState||r.operationalState==="PRE")&&[r.scoreHome,r.scoreAway].every(v=>v==null||v===0);
  if(!scheduled(old)||!scheduled(next)){blockers.push({id:m.oldId,reason:"non_prematch_rekey_requires_separate_review"});continue;}
  actions.push({oldId:m.oldId,newId:m.newId,requiredNewDetail:m.newId+".json",preserveOldDetail:m.oldId+".json",sharedProviders:m.sharedProviders,requiresReferenceInventory:true,requiresSignedValuePreservation:true});
 }
 return {dayKey,actions,blockers,planningComplete:blockers.length===0,applicationAuthorized:false,removalAuthorized:false,publicationAuthorized:false};
}
