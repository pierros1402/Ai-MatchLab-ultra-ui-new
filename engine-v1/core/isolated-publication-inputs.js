// Adapt only the reviewed production resolver's actual read-only contract.
export function buildIsolatedPublicationIdentityOverlay(resolver){
 if(typeof resolver?.isManagedFixtureId!=="function"||typeof resolver?.resolveFixtureId!=="function")
  throw Error("isolated_preview_resolver_contract_unavailable");
 return Object.freeze({resolveEvidenceFixtureId(value,{allowUnmanaged=false}={}){
  const id=typeof value==="string"?value:"";
  if(!id||id.trim()!==id)return {ok:false,managed:false,changed:false};
  if(!resolver.isManagedFixtureId(id))
   return {ok:allowUnmanaged===true,managed:false,changed:false,sourceFixtureId:id,resolvedFixtureId:id};
  const result=resolver.resolveFixtureId(id);
  if(result?.ok!==true||result.sourceFixtureId!==id||result.productionMutationAuthorized!==false||
   typeof result.resolvedFixtureId!=="string"||!result.resolvedFixtureId||
   !resolver.isManagedFixtureId(result.resolvedFixtureId))
   throw Error("isolated_preview_managed_identity_unresolved:"+id);
  const target=resolver.resolveFixtureId(result.resolvedFixtureId);
  if(target?.ok!==true||target.sourceFixtureId!==result.resolvedFixtureId||
   target.resolvedFixtureId!==result.resolvedFixtureId||target.sourceRole!=="retained"||
   target.productionMutationAuthorized!==false||
   result.sourceRole!==(id===result.resolvedFixtureId?"retained":"suppressed_lineage_alias"))
   throw Error("isolated_preview_identity_target_invalid:"+id);
  return {...result,managed:true,changed:id!==result.resolvedFixtureId};
 }});
}

// Use only the admitted shared read view; never enrich held rows from runtime.
export function isolatedPublicationDisplayRows(universe){
 const isolation=universe?.exactProviderIsolation;
 if(isolation?.status!=="DOWNSTREAM_ISOLATED_READ_ONLY"||!Array.isArray(universe.fixtures)||
   !Array.isArray(isolation.eligibleCanonicalIds)||!Array.isArray(isolation.heldCanonicalIds))
  throw Error("isolated_preview_display_partition_invalid");
 const eligible=new Set(isolation.eligibleCanonicalIds),held=new Set(isolation.heldCanonicalIds);
 const rows=universe.fixtures;
 if(eligible.size!==isolation.eligibleCanonicalIds.length||held.size!==isolation.heldCanonicalIds.length||
   new Set(rows.map(r=>r?.canonicalId)).size!==rows.length||eligible.size+held.size!==rows.length||
   rows.some(r=>!r?.canonicalId||eligible.has(r.canonicalId)===held.has(r.canonicalId)))
  throw Error("isolated_preview_display_partition_invalid");
 return {matches:rows.filter(r=>eligible.has(r.canonicalId)&&r.providerRound?.verified===true)
  .map(r=>({canonicalId:r.canonicalId,providerRound:r.providerRound}))};
}
