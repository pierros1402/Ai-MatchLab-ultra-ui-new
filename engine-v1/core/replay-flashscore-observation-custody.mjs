// Revalidate retained observations; absence is not current sporting truth.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {qualifyFlashscoreReplay} from './canonical-terminal-replay-flashscore.mjs';
import {parseFlashscoreFeed} from '../odds/flashscore-fixtures-source.js';
import {athensDayKey,shiftDay} from './daykey.js';
const hash=b=>createHash('sha256').update(b).digest('hex');
const check=(v,r)=>{if(!v)throw Error(r)};
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export function revalidateRetainedFlashscore({priorAuditBytes,priorReportBytes,currentAuditBytes,currentReportBytes,priorProducerCommit,currentProducerCommit,readSaved,readCurrent}){
 const priorAudit=JSON.parse(priorAuditBytes),prior=JSON.parse(priorReportBytes),audit=JSON.parse(currentAuditBytes),current=JSON.parse(currentReportBytes);
 check(audit.dayKey===priorAudit.dayKey&&/^\d{4}-\d{2}-\d{2}$/.test(audit.dayKey),'day_binding');
 for(const [a,ab,r,c] of [[priorAudit,priorAuditBytes,prior,priorProducerCommit],[audit,currentAuditBytes,current,currentProducerCommit]]){
  check(a.schema==='ai-matchlab.canonical-replay-reconciliation-audit.v3'&&a.publicationAuthorized===false,'audit_binding');
  check(r.schema==='ai-matchlab.independent-flashscore-replay-observations.v1'&&r.reconciliationSha256===hash(ab)&&r.producerCommit===c&&r.dayKey===a.dayKey&&r.publicationAuthorized===false&&r.canonicalWriteAuthorized===false&&r.fullCurrentTruthQualified===false,'report_binding');
 }
 function index(rows,key){const m=new Map();for(const r of rows){const k=key(r);check(typeof k==='string'&&k&&!m.has(k),'duplicate_evidence');m.set(k,r);}return m;}
 const key=r=>JSON.stringify([r.path,r.canonicalId]);
 const oldFiles=index(priorAudit.files,r=>r.path),files=index(audit.files,r=>r.path),oldRows=index(prior.rows,key);
 function feeds(report){
  check(Array.isArray(report.feeds),'feed_inventory');
  const offsets=new Set();
  return report.feeds.map(f=>{
   check(Number.isSafeInteger(f.offset)&&!offsets.has(f.offset)&&f.url==='https://2.flashscore.ninja/2/x/feed/f_1_'+f.offset+'_3_en_1','feed_endpoint_binding');offsets.add(f.offset);
   if(!f.responseBase64){check(!f.responseSha256,'incomplete_feed');return null;}
   const raw=Buffer.from(f.responseBase64,'base64');
   check(raw.length<=16000000&&raw.toString('base64')===f.responseBase64&&sha(f.responseSha256)&&hash(raw)===f.responseSha256,'feed_bytes_invalid');
   check(typeof f.observedAt==='string'&&Number.isFinite(Date.parse(f.observedAt))&&athensDayKey(new Date(f.observedAt))===report.observedToday&&f.requestedDay===shiftDay(report.observedToday,f.offset),'feed_clock_binding');
   const rows=parseFlashscoreFeed(raw.toString('utf8'));
   check(rows.length===f.parsedRows,'feed_parse_binding');
   return {...f,raw,rows};
  }).filter(Boolean);
 }
 const past=feeds(prior),now=feeds(current),results=[];
 for(const r of current.rows){
  const base={path:r.path,canonicalId:r.canonicalId,historicalEvidenceRequalified:false,currentTruthQualified:r.boundedTruthQualified===true,publicationAuthorized:false};
  if(r.boundedTruthQualified===true){results.push({...base,decision:'CURRENT_QUALIFIED'});continue;}
  const old=oldRows.get(key(r)),a=oldFiles.get(r.path),b=files.get(r.path);
  if(!old||!a||!b||old.boundedTruthQualified!==true){results.push({...base,decision:'NO_RETAINED_QUALIFICATION'});continue;}
  try{
   check(r.publicationAuthorized===false&&old.publicationAuthorized===false&&r.savedSha256===old.savedSha256&&r.currentSha256===old.currentSha256&&a.savedSha256===b.savedSha256&&a.currentSha256===b.currentSha256&&r.savedSha256===b.savedSha256&&r.currentSha256===b.currentSha256,'canonical_binding_changed');
   const prefix='data/canonical-fixtures/'+audit.dayKey+'/';
   check(r.path.startsWith(prefix)&&/^[-a-z0-9._]+\.json$/.test(r.path.slice(prefix.length)),'unsafe_path');
   const saved=readSaved(r.path),latest=readCurrent(r.path);
   check(hash(saved)===r.savedSha256&&hash(latest)===r.currentSha256,'endpoint_bytes_changed');
   const binding=b.sourceBindings.filter(x=>x.canonicalId===r.canonicalId),oldBinding=a.sourceBindings.filter(x=>x.canonicalId===r.canonicalId);
   check(binding.length===1&&oldBinding.length===1&&equal(binding,oldBinding)&&binding[0].provider==='flashscore'&&binding[0].exactArchivedBinding===true,'native_binding_changed');
   const select=bytes=>JSON.parse(bytes).fixtures.filter(x=>x.canonicalId===r.canonicalId);
   const p=select(saved),q=select(latest);check(p.length===1&&q.length===1,'row_inventory');
   const args={before:p[0],after:q[0],dayKey:audit.dayKey};
   const retained=past.filter(f=>f.rows.some(x=>x.matchId===binding[0].nativeId));
   const replayed=retained.map(f=>qualifyFlashscoreReplay({...args,rawBytes:f.raw,responseSha256:f.responseSha256,observedAt:f.observedAt}));
   check(replayed.length>0&&replayed.every(x=>x.boundedTruthQualified&&x.decision===old.decision),'retained_raw_requalification_failed');
   const currentMatches=now.filter(f=>f.rows.some(x=>x.matchId===binding[0].nativeId));
   const newerConflicts=currentMatches.map(f=>qualifyFlashscoreReplay({...args,rawBytes:f.raw,responseSha256:f.responseSha256,observedAt:f.observedAt})).filter(x=>!x.boundedTruthQualified);
   const decision=newerConflicts.length?'NEWER_CONFLICT_HOLD':currentMatches.length?'CURRENT_REPORT_HOLD':now.length===0?'CURRENT_FEED_UNAVAILABLE_HOLD':'RETAINED_HISTORICAL_ONLY_HOLD';
   results.push({...base,historicalEvidenceRequalified:true,decision,retained:replayed.map(x=>({decision:x.decision,responseSha256:x.responseSha256,observedAt:x.observedAt})),newerConflictCount:newerConflicts.length});
  }catch(e){results.push({...base,decision:'RETAINED_EVIDENCE_REJECTED',reason:e.message});}
 }
 return {schema:'ai-matchlab.replay-flashscore-observation-custody.v1',dayKey:audit.dayKey,priorProducerCommit,currentProducerCommit,priorReportSha256:hash(priorReportBytes),currentReportSha256:hash(currentReportBytes),rows:results,publicationAuthorized:false,canonicalWriteAuthorized:false,admissionOverrideAuthorized:false};
}
