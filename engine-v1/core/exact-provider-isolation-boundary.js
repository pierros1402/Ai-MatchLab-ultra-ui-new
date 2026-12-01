import { isDeepStrictEqual } from "node:util";

const fail = reason => { throw new Error("exact_provider_isolation:"+reason); };
const id = value => typeof value==="string" && value.trim()===value && value.length>0;
const day = value => typeof value==="string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value+"T00:00:00Z")) && new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value;
const canonicalId = row => row?.canonicalId;
function indexRows(rows,dayKey){
  if(!Array.isArray(rows))fail("invalid_rows");
  const byId=new Map(),byAlias=new Map();
  for(const row of rows){
    if(!row||!id(canonicalId(row))||row.dayKey!==dayKey||!id(row.leagueSlug)||
      (row.matchId!==undefined&&row.matchId!==row.canonicalId))fail("invalid_canonical_identity");
    if(byId.has(row.canonicalId))fail("duplicate_canonical_id");
    byId.set(row.canonicalId,row);
    const aliases=Object.entries(row.providerIds||{});
    if(id(row.source)&&id(row.sourceMatchId))aliases.push([row.source,row.sourceMatchId]);
    if(id(row.source)&&id(row.sourceId))aliases.push([row.source,row.sourceId]);
    for(const [provider,native] of aliases){
      if(!id(provider)||!id(native))continue;
      const key=JSON.stringify([provider,native]);
      if(!byAlias.has(key))byAlias.set(key,new Set());
      byAlias.get(key).add(row.canonicalId);
    }
  }
  return {byId,byAlias};
}
const allowedErrors=new Set(["exact_match_page_identity_conflict","independent_provider_observation_conflict"]);

// Pure, default-deny foundation. It can certify only the preservation of a
// frozen canonical row set, not settlement, runtime, or publication safety.
// No I/O and no permission to delete or suppress canonical fixtures.
export function buildExactProviderIsolationBoundary({dayKey,report,rows}){
  if(!day(dayKey)||report?.schema!=="ai-matchlab.exact-provider-conflict-report.v1"||
    report.dayKey!==dayKey||report.status!=="BLOCKED_PENDING_EVIDENCE"||
    typeof report.writeRequested!=="boolean"||report.writesApplied!==0||
    !Number.isSafeInteger(report.candidateWriteCount)||report.candidateWriteCount<0||
    !Array.isArray(report.runErrors)||report.runErrors.length!==0||
    !Array.isArray(report.fixtureQuarantineCandidates)||!report.fixtureQuarantineCandidates.length||
    report.authority?.canonicalIdentityMutation!==false||report.authority?.fixtureSuppression!==false||
    report.authority?.publication!==false)fail("invalid_report");
  const {byId,byAlias}=indexRows(rows,dayKey);
  const protectedIds=new Set(),protectedAliases=new Set();
  for(const candidate of report.fixtureQuarantineCandidates){
    const cid=candidate?.canonicalId,row=byId.get(cid);
    if(!row||protectedIds.has(cid)||candidate.disposition!=="HOLD_FOR_INDEPENDENT_EVIDENCE"||
      !Array.isArray(candidate.errors)||!candidate.errors.length)fail("invalid_candidate");
    const fsid=row.providerIds?.flashscore;
    if(!id(fsid))fail("missing_provider_identity");
    for(const error of candidate.errors){
      if(error?.canonicalId!==cid||!allowedErrors.has(error.error)||
        (error.error==="exact_match_page_identity_conflict"&&error.expected?.providerFixtureId!==fsid)||
        (error.error==="independent_provider_observation_conflict"&&error.providerFixtureId!==fsid))fail("unbound_error");
    }
    protectedIds.add(cid);
    for(const [key,ids] of byAlias){
      if(!ids.has(cid))continue;
      if(ids.size!==1)fail("ambiguous_protected_alias");
      protectedAliases.add(key);
    }
  }
  const frozen=new Map([...protectedIds].map(cid=>[cid,structuredClone(byId.get(cid))]));
  return Object.freeze({
    dayKey,
    protectedCanonicalIds:Object.freeze([...protectedIds].sort()),
    isProtected(row){return protectedIds.has(canonicalId(row));},
    // The entire candidate day must be supplied, not a filtered subset.
    // Missing or changed protected rows and aliases fail closed.
    verifyCandidateRows(candidateRows){
      const next=indexRows(candidateRows,dayKey);
      for(const [cid,row] of frozen){
        if(!next.byId.has(cid)||!isDeepStrictEqual(next.byId.get(cid),row))fail("protected_row_changed_or_missing");
      }
      for(const key of protectedAliases){
        const before=byAlias.get(key),after=next.byAlias.get(key);
        if(!after||after.size!==1||!isDeepStrictEqual(before,after))fail("protected_alias_changed");
      }
      return Object.freeze({ok:true,status:"PROTECTED_CANONICAL_ROWS_PRESERVED",
        protectedCount:frozen.size,authority:Object.freeze({canonicalWrite:false,settlement:false,publication:false})});
    }
  });
}


// The caller supplies the complete current day from its canonical storage.
// Replace exactly one league in memory and validate BEFORE its write.
export function verifyIsolatedLeagueReplacement(boundary,rows,leagueSlug,replacement){
  if(!id(leagueSlug)||!Array.isArray(rows)||!Array.isArray(replacement)||
    replacement.some(row=>row?.leagueSlug!==leagueSlug))fail("invalid_league_replacement");
  return boundary.verifyCandidateRows([
    ...rows.filter(row=>row?.leagueSlug!==leagueSlug),...replacement
  ]);
}
