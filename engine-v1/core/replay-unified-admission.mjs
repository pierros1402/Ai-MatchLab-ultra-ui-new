// Runner-only admission. No production publication or historical-provider custody grant.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {qualifyCanonicalTerminalReplay} from './canonical-terminal-replay.mjs';
import {buildReplayCoverage} from './replay-reconciliation-coverage.mjs';
import {qualifyPersistedFlashscoreLineage} from './replay-flashscore-lineage.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const assert=(ok,reason)=>{if(!ok)throw Error(reason)};
const sha=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
const gitBlob=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
export function unifyReplayAdmission({auditBytes,espnBytes,flashscoreBytes,coverageBytes,lineageBytes,producerCommit,sourceTruthCommit,inventory,readSaved,readCurrent}){
 assert(sha(producerCommit)&&sha(sourceTruthCommit),'commit_binding');
 const audit=JSON.parse(auditBytes),coverage=JSON.parse(coverageBytes),lineage=JSON.parse(lineageBytes);
 const prefix='data/canonical-fixtures/'+audit.dayKey+'/';
 assert(/^\d{4}-\d{2}-\d{2}$/.test(audit.dayKey)&&Array.isArray(inventory)&&inventory.length>0&&new Set(inventory).size===inventory.length,'inventory_invalid');
 const rebuilt=buildReplayCoverage({auditBytes,espnBytes,flashscoreBytes,producerCommit,readSaved,readCurrent});
 assert(equal(rebuilt,coverage),'coverage_replay_mismatch');
 assert(lineage.schema==='ai-matchlab.replay-flashscore-persisted-lineage.v1'&&lineage.producerCommit===producerCommit&&lineage.sourceTruthCommit===sourceTruthCommit&&lineage.coverageSha256===hash(coverageBytes)&&lineage.publicationAuthorized===false&&lineage.fullCurrentTruthQualified===false,'lineage_binding');
 const changed=new Map(audit.files.map(f=>[f.path,f]));
 assert(changed.size===audit.files.length&&audit.changedFiles===changed.size,'audit_inventory');
 const indexed=new Map(coverage.files.map(f=>[f.path,f]));
 const histories=new Map();
 for(const h of lineage.reports){
   assert(!histories.has(h.path)&&h.publicationAuthorized===false,'duplicate_or_authorized_lineage');
   histories.set(h.path,h);
 }
 const files=[];
 for(const path of [...inventory].sort()){
  assert(path.startsWith(prefix)&&/^[-a-z0-9._]+\.json$/.test(path.slice(prefix.length)),'unsafe_inventory_path');
  const saved=readSaved(path),current=readCurrent(path),item=changed.get(path),f=indexed.get(path);
  const base={path,savedSha256:hash(saved),currentSha256:hash(current)};
  if(saved.equals(current)){
   assert(!item&&!f,'unchanged_file_in_drift');
   files.push({...base,decision:'IDENTICAL',runnerReplayEligible:true});continue;
  }
  assert(item&&f&&item.savedSha256===base.savedSha256&&item.currentSha256===base.currentSha256,'unaccounted_drift');
  changed.delete(path);indexed.delete(path);
  const h=histories.get(path);histories.delete(path);
  let decision='HOLD',reason='unqualified_rows';
  if(item.qualified===true){
   assert(!h,'unexpected_legacy_lineage');
   const legacy=qualifyCanonicalTerminalReplay(saved,current);
   assert(legacy.savedSha256===base.savedSha256&&legacy.currentSha256===base.currentSha256&&legacy.publicationAuthorized===false&&legacy.canonicalWriteAuthorized===false,'legacy_replay_binding');
   decision='LEGACY_EXACT_TERMINAL';reason=null;
  }else if(f.allRowsBoundedQualified&&f.rows.length>0){
   if(f.envelopeQualification.structuralCompatibility===true){
    assert(!h,'unexpected_compatible_lineage');decision='BOUNDED_ROWS_AND_ENVELOPE';reason=null;
   }else if(f.envelopeQualification.reason==='flashscore_intermediate_lineage_required'){
    reason='lineage_not_verified';
    if(h?.persistedLineageVerified===true){
     assert(h.historicalProviderObservationVerified===false&&h.fileAdmissionAuthorized===false&&Array.isArray(h.bindings)&&h.bindings.length>1&&h.bindings[0].commit===sourceTruthCommit,'lineage_claim_invalid');
     const versions=h.bindings.map(b=>{
      assert(sha(b.commit)&&sha(b.blob),'lineage_object_binding');
      const raw=Buffer.from(b.bytesBase64,'base64');
      assert(raw.toString('base64')===b.bytesBase64&&hash(raw)===b.sha256&&gitBlob(raw)===b.blob,'lineage_bytes_invalid');return raw;
     });
     const result=qualifyPersistedFlashscoreLineage({saved,current,versions,dayKey:audit.dayKey,leagueSlug:path.slice(prefix.length,-5),qualifiedRows:f.rows.map(r=>r.canonicalId)});
     assert(result.persistedLineageVerified&&equal(result.steps,h.steps),'lineage_replay_mismatch');
     decision='BOUNDED_ROWS_AND_PERSISTED_LINEAGE';reason=null;
    }
   }else{assert(!h,'unexpected_lineage');reason=f.envelopeQualification.reason;}
  }else assert(!h,'unexpected_unqualified_lineage');
  files.push({...base,decision,reason,runnerReplayEligible:decision!=='HOLD'});
 }
 assert(changed.size===0&&indexed.size===0&&histories.size===0,'unconsumed_evidence');
 const holds=files.filter(f=>!f.runnerReplayEligible);
 return {schema:'ai-matchlab.replay-unified-admission.v1',producerCommit,sourceTruthCommit,dayKey:audit.dayKey,
 auditSha256:hash(auditBytes),coverageSha256:hash(coverageBytes),lineageSha256:hash(lineageBytes),
 files,summary:{inventory:files.length,eligible:files.length-holds.length,held:holds.length,heldPaths:holds.map(f=>f.path)},
 runnerReplayAuthorized:holds.length===0,canonicalWriteAuthorized:false,publicationAuthorized:false,historicalProviderCustodyVerified:false};
}
