// Verify persisted intermediate refreshes, not historical provider responses.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
const hash=b=>createHash('sha256').update(b).digest('hex');
const instant=x=>typeof x==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/i.test(x)&&Number.isFinite(Date.parse(x));
const omit=(o,keys)=>Object.fromEntries(Object.entries(o).filter(([k])=>!keys.includes(k)));
const require=(ok,reason)=>{if(!ok)throw Error(reason)};
const bundle=['status','statusType','rawStatus','minute','scoreHome','scoreAway','penalties','decidedBy','statusCorrection'];
function semantic(row){
 const copy=omit(row,['lastSeenAt']);
 if(copy.statusCorrection)copy.statusCorrection=omit(copy.statusCorrection,['correctedAt']);
 return copy;
}
function index(doc){
 require(Array.isArray(doc.fixtures)&&doc.count===doc.fixtures.length,'invalid_inventory');
 const ids=doc.fixtures.map(r=>r.canonicalId);
 require(ids.every(x=>typeof x==='string'&&x)&&new Set(ids).size===ids.length,'invalid_identity');
 return ids;
}
export function qualifyPersistedFlashscoreLineage({saved,current,versions,dayKey,leagueSlug,qualifiedRows}){
 const base={persistedLineageVerified:false,historicalProviderObservationVerified:false,fileAdmissionAuthorized:false,publicationAuthorized:false};
 try{
  require(Buffer.isBuffer(saved)&&Buffer.isBuffer(current)&&Array.isArray(versions)&&versions.length>1&&versions.length<=256,'invalid_lineage_inputs');
  require(versions.every(Buffer.isBuffer)&&versions[0].equals(saved)&&versions.at(-1).equals(current),'endpoint_bytes_mismatch');
  const docs=versions.map(b=>JSON.parse(b));
  const first=docs[0],last=docs.at(-1),ids=index(first);
  const allowed=new Set(qualifiedRows);
  require(allowed.size===qualifiedRows.length,'duplicate_qualified_row');
  const net=first.fixtures.filter((r,i)=>!equal(r,last.fixtures[i])).map(r=>r.canonicalId);
  require(equal([...allowed].sort(),net.sort()),'net_drift_coverage_mismatch');
  const touched=new Set(),steps=[];
  for(let i=1;i<docs.length;i++){
   const a=docs[i-1],b=docs[i];
   require(a.dayKey===dayKey&&b.dayKey===dayKey&&a.leagueSlug===leagueSlug&&b.leagueSlug===leagueSlug,'envelope_identity');
   require(equal(index(b),ids)&&equal(omit(a,['fixtures','updatedAt','sourceMeta']),omit(b,['fixtures','updatedAt','sourceMeta'])),'frozen_envelope');
   require(a.sourceMeta&&b.sourceMeta&&equal(omit(a.sourceMeta,['flashscoreFinalRefresh']),omit(b.sourceMeta,['flashscoreFinalRefresh'])),'unreviewed_metadata');
   const f=b.sourceMeta.flashscoreFinalRefresh;
   require(f&&equal(Object.keys(f).sort(),['changedRows','matchedBy','mergedAt','offsets','requestedDayKey'].sort())&&f.matchedBy==='exact_source_id'&&f.requestedDayKey===dayKey,'refresh_binding');
   require([a.updatedAt,b.updatedAt,f.mergedAt].every(instant)&&Date.parse(a.updatedAt)<Date.parse(f.mergedAt)&&Date.parse(f.mergedAt)<=Date.parse(b.updatedAt),'refresh_chronology');
   require(Array.isArray(f.offsets)&&f.offsets.length>0&&f.offsets.every(Number.isSafeInteger)&&new Set(f.offsets).size===f.offsets.length,'offset_contract');
   const changed=[];
   for(let j=0;j<ids.length;j++){
    const x=a.fixtures[j],y=b.fixtures[j],terminal=last.fixtures[j];
    if(equal(x,y))continue;
    require(allowed.has(x.canonicalId)&&x.source==='flashscore'&&y.source==='flashscore'&&x.dayKey===dayKey&&y.dayKey===dayKey,'unqualified_intermediate_row');
    require(typeof x.providerIds?.flashscore==='string'&&x.providerIds.flashscore===x.sourceId&&x.sourceId===x.sourceMatchId&&
      x.providerTeamIds?.flashscore?.home&&x.providerTeamIds?.flashscore?.away&&x.providerTeamIds.flashscore.home!==x.providerTeamIds.flashscore.away,'native_binding');
    require(equal(omit(x,[...bundle,'lastSeenAt']),omit(y,[...bundle,'lastSeenAt'])),'frozen_row');
    require([x.lastSeenAt,y.lastSeenAt].every(instant)&&Date.parse(x.lastSeenAt)<=Date.parse(y.lastSeenAt)&&Date.parse(a.updatedAt)<=Date.parse(y.lastSeenAt)&&Date.parse(y.lastSeenAt)<=Date.parse(f.mergedAt),'row_chronology');
    require(equal(semantic(y),semantic(terminal)),'intermediate_truth_differs_from_qualified_endpoint');
    if(touched.has(x.canonicalId))require(equal(semantic(x),semantic(y)),'terminal_rewrite');
    else require(['STATUS_SCHEDULED','PRE','SCHEDULED','NS'].includes(x.status)&&x.scoreHome==null&&x.scoreAway==null,'previous_truth_not_open');
    if(y.status==='FT')require(y.rawStatus==='STATUS_FINAL'&&y.statusType==='STATUS_FINAL'&&y.minute==='FT'&&[y.scoreHome,y.scoreAway].every(n=>Number.isSafeInteger(n)&&n>=0),'terminal_bundle');
    else require(y.status==='STATUS_POSTPONED'&&y.rawStatus===y.status&&y.statusType===y.status&&y.scoreHome===null&&y.scoreAway===null&&y.minute===null&&y.statusCorrection?.correctedAt===y.lastSeenAt,'postponement_bundle');
    touched.add(x.canonicalId);changed.push(x.canonicalId);
   }
   require(changed.length>0&&changed.length===f.changedRows,'refresh_counter_mismatch');
   steps.push({beforeSha256:hash(versions[i-1]),afterSha256:hash(versions[i]),changed,changedRows:f.changedRows,mergedAt:f.mergedAt});
  }
  require(equal([...touched].sort(),[...allowed].sort()),'incomplete_lineage');
  return {...base,persistedLineageVerified:true,steps};
 }catch(e){return {...base,reason:e.message};}
}
