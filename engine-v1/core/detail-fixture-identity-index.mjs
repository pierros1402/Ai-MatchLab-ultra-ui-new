// Candidate identity admission for Details. No production integration in this module.
const id = value => String(value ?? "").trim();
const aliases = row => ["canonicalId","matchId","providerMatchId","sourceMatchId","matchKey"].map(k=>id(row[k])).filter(Boolean);
export function createDetailFixtureIdentityIndex(fixtures) {
  if (!Array.isArray(fixtures)) throw Error("invalid_fixture_universe");
  const primary=new Map(), candidates=new Map();
  for(const row of fixtures){
    if (!row || typeof row!=="object" || Array.isArray(row)) throw Error("invalid_fixture_row");
    const key=id(row.canonicalId)||id(row.matchId);
    if(!key) throw Error("missing_fixture_identity");
    if(primary.has(key)) throw Error("duplicate_primary_fixture_identity:"+key);
    primary.set(key,row);
    for(const alias of new Set(aliases(row))){
      if(!candidates.has(alias)) candidates.set(alias,new Set());
      candidates.get(alias).add(key);
    }
  }
  function resolve(fileId,detail){
    const key=id(fileId), canonical=id(detail?.basic?.canonicalId);
    if(!key) throw Error("missing_detail_identity");
    if(canonical){
      if(canonical!==key) throw Error("detail_filename_canonical_mismatch:"+key);
      const row=primary.get(canonical);
      if(!row||id(row.canonicalId)!==canonical) throw Error("detail_canonical_unmatched:"+canonical);
      return row;
    }
    const row=primary.get(key);
    if(!row) throw Error("detail_primary_unmatched:"+key);
    if(candidates.get(key)?.size!==1) throw Error("ambiguous_legacy_detail_identity:"+key);
    for(const legacy of [detail?.matchId,detail?.basic?.matchId,detail?.fixture?.matchId].map(id).filter(Boolean)){
      const matches=candidates.get(legacy);
      if(!matches||matches.size!==1||!matches.has(key)) throw Error("detail_legacy_identity_conflict:"+key);
    }
    return row;
  }
  return Object.freeze({resolve,primaryCount:primary.size,ambiguousAliasCount:[...candidates.values()].filter(s=>s.size>1).length});
}
