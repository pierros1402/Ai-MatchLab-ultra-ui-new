// Evidence accounting only: row qualification is not file admission.
import {createHash} from 'node:crypto';
const hash=b=>createHash('sha256').update(b).digest('hex');
const check=(ok,reason)=>{if(!ok)throw Error(reason)};
const key=(path,id)=>JSON.stringify([path,id]);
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
 const positive={espn:new Set(['EXACT_TERMINAL_BUNDLE','EXACT_WRONG_DAY_REMOVAL','NO_SPORTING_TRUTH_CHANGE']),flashscore:new Set(['EXACT_FLASHSCORE_FINAL','EXACT_FLASHSCORE_POSTPONEMENT'])};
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
    allRowsBoundedQualified:rows.every(r=>r.boundedTruthQualified),fileAdmissionAuthorized:false});
 }
 check(records.size===0,'unconsumed_provider_rows');
 return {schema:'ai-matchlab.replay-reconciliation-coverage.v1',producerCommit,dayKey:audit.dayKey,reconciliationSha256,
   espnSha256:hash(espnBytes),flashscoreSha256:hash(flashscoreBytes),files,
   summary:{files:files.length,legacyQualifiedFiles:files.filter(f=>f.legacyQualified).length,
     blockedFiles:files.filter(f=>!f.legacyQualified).length,
     blockedFileRows:files.filter(f=>!f.legacyQualified).flatMap(f=>f.rows).length,
     boundedQualifiedRows:files.filter(f=>!f.legacyQualified).flatMap(f=>f.rows).filter(r=>r.boundedTruthQualified).length,
     holdRows:files.filter(f=>!f.legacyQualified).flatMap(f=>f.rows).filter(r=>!r.boundedTruthQualified).length,
     blockedFilesWithAllRowsBoundedQualified:files.filter(f=>!f.legacyQualified&&f.allRowsBoundedQualified).length},
   fullCurrentTruthQualified:false,canonicalWriteAuthorized:false,publicationAuthorized:false};
}
