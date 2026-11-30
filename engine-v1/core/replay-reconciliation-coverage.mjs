// Evidence accounting only: row qualification is not file admission.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
const hash=b=>createHash('sha256').update(b).digest('hex');
const check=(ok,reason)=>{if(!ok)throw Error(reason)};
const key=(path,id)=>JSON.stringify([path,id]);
// Validate the producer envelope independently of the row count. This is a
// structural compatibility result, not authentication of past acquisitions.
export function qualifyReplayEnvelope(before,after,rows,dayKey,leagueSlug){
 const hold=reason=>({structuralCompatibility:false,reason,historicalProvenanceVerified:false});
 const pass=kind=>({structuralCompatibility:true,kind,historicalProvenanceVerified:false});
 const instant=x=>typeof x==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/i.test(x)&&Number.isFinite(Date.parse(x));
 const omit=(o,keys)=>Object.fromEntries(Object.entries(o).filter(([k])=>!keys.includes(k)));
 const same=(a,b)=>equal(a,b);
 if(!before||!after||!Array.isArray(before.fixtures)||!Array.isArray(after.fixtures)||
   before.dayKey!==dayKey||after.dayKey!==dayKey||before.leagueSlug!==leagueSlug||after.leagueSlug!==leagueSlug||
   !same(omit(before,['fixtures','sourceMeta','updatedAt']),omit(after,['fixtures','sourceMeta','updatedAt'])))return hold('frozen_envelope_drift');
 if(before.count!==before.fixtures.length||after.count!==after.fixtures.length||
   !same(before.fixtures.map(r=>r.canonicalId),after.fixtures.map(r=>r.canonicalId)))return hold('membership_or_order_drift');
 if(!rows.length||rows.some(r=>!r.boundedTruthQualified))return hold('unqualified_rows');
 if(!instant(before.updatedAt)||!instant(after.updatedAt)||Date.parse(after.updatedAt)<Date.parse(before.updatedAt))return hold('envelope_clock_invalid');
 const b=before.sourceMeta,a=after.sourceMeta;
 if(!b||!a||typeof b!=='object'||typeof a!=='object'||Array.isArray(b)||Array.isArray(a))return hold('metadata_shape');
 // A certificate-only refresh is not a producer status merge. Prove the
 // whole envelope unchanged and independently scope the exact row delta.
 if(rows.every(r=>r.provider==='espn'&&r.decision==='EXACT_KICKOFF_CERTIFICATE_REFRESH')){
   if(!same(omit(before,['fixtures']),omit(after,['fixtures'])))return hold('certificate_refresh_envelope_drift');
   const ids=before.fixtures.map(r=>r.canonicalId),qualified=rows.map(r=>r.canonicalId);
   if(new Set(ids).size!==ids.length||new Set(qualified).size!==qualified.length)return hold('certificate_refresh_duplicate_identity');
   const changed=[];
   for(let i=0;i<before.fixtures.length;i++){
     const x=before.fixtures[i],y=after.fixtures[i];
     if(same(x,y))continue;
     if(!qualified.includes(x.canonicalId)||x.source!=='espn'||!same(omit(x,['exactProviderKickoffEvidence']),omit(y,['exactProviderKickoffEvidence'])))return hold('certificate_refresh_row_scope');
     if(!x.exactProviderKickoffEvidence||!y.exactProviderKickoffEvidence||same(x.exactProviderKickoffEvidence,y.exactProviderKickoffEvidence))return hold('certificate_refresh_missing_delta');
     changed.push(x.canonicalId);
   }
   if(!same(changed.sort(),[...qualified].sort()))return hold('certificate_refresh_coverage');
   return pass('ESPN_CERTIFICATE_ONLY_UNCHANGED_ENVELOPE');
 }
 if(rows.every(r=>r.provider==='espn')){
   const mutable=['acquisitionProvider','requestedLeagueSlug','providerFetchSlugs','exactIdAdjacentDateFallback','exactEventSummaryReconciliation','mergedAt','mode'];
   if(!same(omit(b,mutable),omit(a,mutable)))return hold('unreviewed_espn_metadata');
   if(a.acquisitionProvider!=='espn_direct_league_status'||a.requestedLeagueSlug!==leagueSlug||a.requestedDayKey!==dayKey||
      a.mode!=='targeted_live_status_refresh'||!instant(a.mergedAt)||Date.parse(a.mergedAt)>Date.parse(after.updatedAt)||Date.parse(a.mergedAt)<=Date.parse(before.updatedAt)||
      !Array.isArray(a.providerFetchSlugs)||a.providerFetchSlugs.length!==1||a.providerFetchSlugs[0]!==leagueSlug)return hold('espn_envelope_binding');
   if(!['espn_all_scoreboard','espn_direct_league_status'].includes(b.acquisitionProvider)||
      !['supplemental_target_seed_only','targeted_live_status_refresh'].includes(b.mode))return hold('espn_prior_mode');
   const emptyFallback={candidates:0,matches:0,fetches:[]};
   const emptySummary={removalEvidenceSchema:'ai-matchlab.exact-wrongday-removal.v2',recoveredRemovalEvidenceRows:0,currentRunWrongDayRemovedRows:0,
     candidates:0,sameDayMatches:0,wrongDayMatches:0,wrongDayRemovedRows:0,wrongDayIdentityRejectedRows:0,fetches:[],
     policy:{exactProviderIdOnly:true,authoritativeEventDayOnly:true,teamIdentityRequired:true,homeAwayOrientationRequired:true,crossDayStatusPromotion:false,heuristicFinalPromotion:false}};
   if(!same(a.exactIdAdjacentDateFallback,emptyFallback)||!same(a.exactEventSummaryReconciliation,emptySummary)||
     (b.exactIdAdjacentDateFallback!==undefined&&!same(b.exactIdAdjacentDateFallback,emptyFallback))||
     (b.exactEventSummaryReconciliation!==undefined&&!same(b.exactEventSummaryReconciliation,emptySummary)))return hold('nonempty_or_unreviewed_reconciliation');
   // Producer assigns mergedAt before writeCanonicalLeague assigns updatedAt.
   // Require every changed observation to precede the merge and follow archive.
   const byId=new Map(after.fixtures.map(r=>[r.canonicalId,r]));
   if(rows.some(r=>{const time=byId.get(r.canonicalId)?.lastSeenAt;
     return !instant(time)||Date.parse(time)>Date.parse(a.mergedAt)||Date.parse(time)<Date.parse(before.updatedAt);}))
     return hold('espn_row_clock_binding');
   return pass('ESPN_EMPTY_RECONCILIATION_ENVELOPE');
 }
 if(rows.every(r=>r.provider==='flashscore')){
   if(!same(omit(b,['flashscoreFinalRefresh']),omit(a,['flashscoreFinalRefresh'])))return hold('unreviewed_flashscore_metadata');
   const f=a.flashscoreFinalRefresh;
   if(!f||!same(Object.keys(f).sort(),['changedRows','matchedBy','mergedAt','offsets','requestedDayKey'].sort())||
     f.matchedBy!=='exact_source_id'||f.requestedDayKey!==dayKey||!instant(f.mergedAt)||Date.parse(f.mergedAt)!==Date.parse(after.updatedAt)||
     !Array.isArray(f.offsets)||!f.offsets.length||!f.offsets.every(Number.isSafeInteger)||new Set(f.offsets).size!==f.offsets.length||
     !Number.isSafeInteger(f.changedRows)||f.changedRows<=0||f.changedRows>rows.length)return hold('flashscore_refresh_binding');
   if(b.flashscoreFinalRefresh!==undefined)return hold('prior_flashscore_refresh_requires_lineage');
   if(f.changedRows===rows.length)return pass('FLASHSCORE_EXACT_REFRESH_ENVELOPE');
   // The latest producer counter is not cumulative. Timestamps alone cannot
   // establish the intermediate writes, even when they explain the count.
   const byId=new Map(after.fixtures.map(r=>[r.canonicalId,r]));
   const times=rows.map(r=>byId.get(r.canonicalId)?.lastSeenAt);
   if(times.some(v=>!instant(v)||Date.parse(v)<Date.parse(before.updatedAt)||Date.parse(v)>Date.parse(f.mergedAt)))
     return hold('flashscore_row_clock_binding');
   return {...hold('flashscore_intermediate_lineage_required'),
     latestRefreshCounter:f.changedRows,totalArchivedRowDrift:rows.length,
     rowObservationTimes:times,distinctObservationTimes:new Set(times).size,
     latestObservationCount:times.filter(v=>Date.parse(v)===Math.max(...times.map(Date.parse))).length};
 }
 return hold('mixed_provider_envelope');
}
export function buildReplayCoverage({auditBytes,espnBytes,flashscoreBytes,producerCommit,readSaved,readCurrent}){
 const audit=JSON.parse(auditBytes),espn=JSON.parse(espnBytes),fs=JSON.parse(flashscoreBytes);
 const reconciliationSha256=hash(auditBytes);
 check(audit.schema==='ai-matchlab.canonical-replay-reconciliation-audit.v3'&&audit.publicationAuthorized===false,'audit_contract');
 check(espn.schema==='ai-matchlab.espn-replay-bounded-truth-qualification.v1'&&fs.schema==='ai-matchlab.independent-flashscore-replay-observations.v1','provider_schema');
 for(const report of [espn,fs])check(report.reconciliationSha256===reconciliationSha256&&report.dayKey===audit.dayKey&&report.producerCommit===producerCommit&&report.publicationAuthorized===false&&report.fullCurrentTruthQualified===false&&report.canonicalWriteAuthorized===false,'provider_report_binding');
 const records=new Map();
 for(const [provider,report] of [['espn',espn],['flashscore',fs]])for(const row of report.rows){
  const k=key(row.path,row.canonicalId);
  check(!records.has(k)&&row.publicationAuthorized===false&&typeof row.boundedTruthQualified==='boolean','duplicate_or_invalid_provider_row');
  records.set(k,{provider,row});
 }
 const files=[],seen=new Set();
 const positive={espn:new Set(['EXACT_TERMINAL_BUNDLE','EXACT_WRONG_DAY_REMOVAL','NO_SPORTING_TRUTH_CHANGE','EXACT_KICKOFF_CERTIFICATE_REFRESH']),flashscore:new Set(['EXACT_FLASHSCORE_FINAL','EXACT_FLASHSCORE_POSTPONEMENT'])};
 for(const item of audit.files){
  check(!seen.has(item.path),'duplicate_file');seen.add(item.path);
  const prefix='data/canonical-fixtures/'+audit.dayKey+'/';
  check(item.path.startsWith(prefix)&&/^[-a-z0-9._]+\.json$/.test(item.path.slice(prefix.length)),'unsafe_path');
  const current=readCurrent(item.path),saved=readSaved(item.path);
  check(hash(saved)===item.savedSha256&&hash(current)===item.currentSha256,'canonical_hash_mismatch');
  const bindings=new Map();
  for(const b of item.sourceBindings){
    check(typeof b.canonicalId==='string'&&b.canonicalId&&!bindings.has(b.canonicalId),'duplicate_binding');
    bindings.set(b.canonicalId,b);
  }
  const changed=new Set(item.fieldDiff.fixtures.map(d=>d.path[0]));
  check(changed.size===bindings.size&&[...changed].every(id=>bindings.has(id)),'field_diff_binding_mismatch');
  const rows=[];
  for(const [id,b] of bindings){
    const k=key(item.path,id),rec=records.get(k);
    if(rec){
      check(!item.qualified&&rec.provider===b.provider&&rec.row.savedSha256===item.savedSha256&&rec.row.currentSha256===item.currentSha256,'provider_row_binding');
      if(rec.row.boundedTruthQualified)check(b.exactArchivedBinding===true&&positive[b.provider].has(rec.row.decision),'invalid_positive_decision');
      else check(rec.row.decision==='HOLD','invalid_hold_decision');
      records.delete(k);
    }
    rows.push({canonicalId:id,provider:b.provider,decision:item.qualified?'LEGACY_FILE_QUALIFIED':rec?.row.decision??'HOLD',
      boundedTruthQualified:item.qualified===true||rec?.row.boundedTruthQualified===true,
      changedFields:item.fieldDiff.fixtures.filter(d=>d.path[0]===id).map(d=>d.path.slice(1)),
      historicalObservationVerified:false});
  }
  files.push({path:item.path,savedSha256:item.savedSha256,currentSha256:item.currentSha256,legacyQualified:item.qualified===true,
    rows,envelopeChanges:item.fieldDiff.envelope,fixtureOrderChanged:item.fieldDiff.fixtureOrderChanged,
    allRowsBoundedQualified:rows.every(r=>r.boundedTruthQualified),
    envelopeQualification:item.qualified?{structuralCompatibility:false,reason:'legacy_not_requalified',historicalProvenanceVerified:false}:qualifyReplayEnvelope(JSON.parse(saved),JSON.parse(current),rows,audit.dayKey,item.path.slice(prefix.length,-5)),fileAdmissionAuthorized:false});
 }
 check(records.size===0,'unconsumed_provider_rows');
 return {schema:'ai-matchlab.replay-reconciliation-coverage.v1',producerCommit,dayKey:audit.dayKey,reconciliationSha256,
   espnSha256:hash(espnBytes),flashscoreSha256:hash(flashscoreBytes),files,
   summary:{files:files.length,legacyQualifiedFiles:files.filter(f=>f.legacyQualified).length,
     blockedFiles:files.filter(f=>!f.legacyQualified).length,
     blockedFileRows:files.filter(f=>!f.legacyQualified).flatMap(f=>f.rows).length,
     boundedQualifiedRows:files.filter(f=>!f.legacyQualified).flatMap(f=>f.rows).filter(r=>r.boundedTruthQualified).length,
     holdRows:files.filter(f=>!f.legacyQualified).flatMap(f=>f.rows).filter(r=>!r.boundedTruthQualified).length,
     blockedFilesWithAllRowsBoundedQualified:files.filter(f=>!f.legacyQualified&&f.allRowsBoundedQualified).length,
     structurallyCompatibleEnvelopes:files.filter(f=>f.envelopeQualification.structuralCompatibility).length},
   fullCurrentTruthQualified:false,canonicalWriteAuthorized:false,publicationAuthorized:false};
}
