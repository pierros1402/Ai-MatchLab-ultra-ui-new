import {isDeepStrictEqual as equal} from "node:util";

const fail=reason=>{throw Error("isolated_runtime_semantics:"+reason);};
const id=row=>row?.canonicalId||row?.matchId;
const timestamp=value=>typeof value==="string"&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
function normalize(row,syncedAt){
  const matchId=String(row.matchId||row.id||row.eventId||"").trim();
  const matchKey=String(row.matchKey||"").trim();
  if(!matchId||!timestamp(syncedAt))fail("normalization_input");
  return {...row,matchId,matchKey:matchKey||row.matchKey||null,dayKey:String(row.dayKey),
    state:row.state||"staging",source:row.source||"canonical-fixtures",
    sources:{...(row.sources&&typeof row.sources==="object"?row.sources:{}),
      canonicalFixtures:{sourceFile:"canonical-fixtures/"+row.dayKey+"/"+row.leagueSlug+".json",syncedAt}},
    meta:{...(row.meta&&typeof row.meta==="object"?row.meta:{}),canonicalFixtureSync:true}};
}
// Deliberately stricter than the legacy fuzzy writer: any ambiguous or
// non-exact replacement is held rather than independently blessed.
// Existing unrelated/held rows and document metadata must stay identical.
export function verifyIsolatedRuntimeSemantics({before,after,canonicalRows,protectedCanonicalIds,day}){
  if(!Array.isArray(before?.fixtures)||!Array.isArray(after?.fixtures)||!Array.isArray(canonicalRows)||
    !Array.isArray(protectedCanonicalIds)||!protectedCanonicalIds.length)fail("invalid_input");
  const {fixtures:oldRows,...oldMeta}=before,{fixtures:newRows,...newMeta}=after;
  if(!equal(oldMeta,newMeta)||newRows.length<oldRows.length)fail("document_or_membership_changed");
  const held=new Set(protectedCanonicalIds);
  const expected=new Map();
  for(const row of canonicalRows){
    if(!row?.canonicalId||row.dayKey!==day||expected.has(row.canonicalId))fail("invalid_canonical_identity");
    expected.set(row.canonicalId,row);
  }
  for(const cid of held)if(!expected.has(cid))fail("missing_held");
  const seen=new Set();
  for(let i=0;i<newRows.length;i++){
    const row=newRows[i],old=oldRows[i],cid=id(row);
    if(!row||typeof row!=="object")fail("invalid_runtime_row");
    if(old&&equal(old,row)){
      if(expected.has(cid)&&!held.has(cid)){
        if(seen.has(cid)||!equal(row,normalize(expected.get(cid),row.sources?.canonicalFixtures?.syncedAt)))fail("stale_or_duplicate_eligible");
        seen.add(cid);
      }
      continue;
    }
    if(!expected.has(cid)||held.has(cid)||seen.has(cid)||row.canonicalId!==cid||row.matchId!==cid)fail("unauthorized_runtime_change");
    if(old&&(id(old)!==cid||old.dayKey!==day))fail("nonexact_runtime_replacement");
    if(!equal(row,normalize(expected.get(cid),row.sources?.canonicalFixtures?.syncedAt)))fail("canonical_runtime_mismatch");
    seen.add(cid);
  }
  for(const cid of expected.keys())if(!held.has(cid)&&!seen.has(cid))fail("eligible_missing");
  return Object.freeze({ok:true,status:"ISOLATED_RUNTIME_SEMANTICS_VERIFIED",eligibleCount:seen.size,
    authority:Object.freeze({productionWrite:false,publication:false,settlement:false})});
}
