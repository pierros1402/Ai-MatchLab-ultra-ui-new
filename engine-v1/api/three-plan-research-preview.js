import fs from 'node:fs';
import path from 'node:path';
import {assessThreePlanCommonTruth} from '../value/three-plan-research-report-dataset.js';
import {serializeThreePlanPublicDownload} from '../value/three-plan-research-report-export.js';
import {digest,signature} from '../value/unified-shadow.js';
const labels=['Plan A','Plan B','Plan C'];
const markets=['OU25','BTTS','1X2'];
const metrics=['picks','uniqueMatches','wins','losses','settled','voids','unresolved','hitRate'];
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
function validDay(x){return typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;}
function summary(rows){
 const wins=rows.filter(r=>r.result==='WIN').length,losses=rows.filter(r=>r.result==='LOSS').length;
 return {picks:rows.length,uniqueMatches:new Set(rows.map(r=>r.canonicalMatchId)).size,wins,losses,settled:wins+losses,voids:rows.filter(r=>r.result==='VOID').length,unresolved:rows.filter(r=>r.result==='UNRESOLVED').length,hitRate:wins+losses?wins/(wins+losses):null};
}
function checkedSummary(rows,s){
 const expected=summary(rows);
 if(!s||metrics.some(k=>s[k]!==expected[k]))throw Error('abc_preview_statistics_mismatch');
 return expected;
}
/** Browser-safe projection of explicitly admitted immutable research bytes.
 * This is not a production release or a grant of performance certification. */
export function projectThreePlanResearchPreview(dataset){
 const {datasetSignature,...body}=dataset??{};
 if(!hash(datasetSignature)||signature(body)!==datasetSignature||body.schema!=='ai-matchlab.three-plan-research-dataset.v1'||body.publicationAuthorized!==false||body.performanceCertified!==false||body.zeroPicksCertified!==false||!validDay(body.startDay)||!validDay(body.endDay)||body.endDay<body.startDay||!Array.isArray(body.plans)||body.plans.length!==3)throw Error('abc_preview_dataset_invalid');
 const plans=body.plans.map((p,i)=>{
  if(p.label!==labels[i]||!['RESEARCH_ONLY','HOLD','NOT_AVAILABLE'].includes(p.status))throw Error('abc_preview_plan_invalid');
  if(p.status!=='RESEARCH_ONLY'){
   if(p.picks!==null||p.summary!==null||p.byMarket!==null||p.daily!==null)throw Error('abc_preview_unavailable_stats');
   return {label:p.label,status:p.status,picks:null,summary:null,byMarket:null,daily:null};
  }
  if(!Array.isArray(p.picks)||!p.byMarket)throw Error('abc_preview_rows_invalid');
  const seen=new Set();
  const picks=p.picks.map(r=>{
   const key=r.canonicalMatchId+'|'+r.market;
   if(seen.has(key)||r.plan!==p.label||!/^cid_[A-Za-z0-9_]+$/.test(r.canonicalMatchId||'')||!markets.includes(r.market)||!['WIN','LOSS','VOID','UNRESOLVED'].includes(r.result)||!validDay(r.date)||r.date<body.startDay||r.date>body.endDay||typeof r.pick!=='string'||!Number.isFinite(Date.parse(r.kickoffUtc)))throw Error('abc_preview_row_invalid');
   seen.add(key);
   const settled=['WIN','LOSS'].includes(r.result);
   if(settled&&(!Number.isSafeInteger(r.finalScore?.homeScore)||!Number.isSafeInteger(r.finalScore?.awayScore)||r.finalScore.homeScore<0||r.finalScore.awayScore<0||r.finalScore.scoreKey!==r.finalScore.homeScore+'-'+r.finalScore.awayScore||r.finalResultProvenance?.verifiedFinalTruth!==true))throw Error('abc_preview_score_invalid');
   const text=v=>typeof v==='string'&&v.trim()?v:null;
   if(!Array.isArray(r.modelScores)||!r.modelScores.length||!r.modelScores.every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1)||r.modelScoreKind!==(i===0?'SINGLE_SOURCE':'SEPARATE_SOURCE_SCORES')||(i===0&&r.modelScores.length!==1))throw Error('abc_preview_model_scores_invalid');
   return {homeTeam:text(r.homeTeam),awayTeam:text(r.awayTeam),leagueSlug:text(r.leagueSlug),modelScores:[...r.modelScores],modelScoreKind:r.modelScoreKind,date:r.date,canonicalMatchId:r.canonicalMatchId,market:r.market,pick:r.pick,kickoffUtc:r.kickoffUtc,terminalStatus:typeof r.terminalStatus==='string'?r.terminalStatus:null,result:r.result,finalScore:settled?r.finalScore.scoreKey:null};
  });
  const days=(Date.parse(body.endDay)-Date.parse(body.startDay))/86400000+1;
  if(!Number.isInteger(days)||days>3660||!Array.isArray(p.daily)||p.daily.length!==days)throw Error('abc_preview_daily_invalid');
  const daily=p.daily.map((d,n)=>{
   const date=new Date(Date.parse(body.startDay)+n*86400000).toISOString().slice(0,10);
   if(d.date!==date||!d.byMarket||! /^[a-f0-9]{40}$/.test(d.truthHead||'')||!hash(d.truthSourceSignature))throw Error('abc_preview_daily_invalid');
   const rows=picks.filter(r=>r.date===date);
   if(p.picks.some(r=>r.date===date&&r.truthSourceSignature!==d.truthSourceSignature))throw Error('abc_preview_truth_row_mismatch');
   return {date,truthHead:d.truthHead,truthSourceSignature:d.truthSourceSignature,summary:checkedSummary(rows,d.summary),byMarket:Object.fromEntries(markets.map(m=>[m,checkedSummary(rows.filter(r=>r.market===m),d.byMarket[m])]))};
  });
  return {label:p.label,status:p.status,picks,summary:checkedSummary(picks,p.summary),byMarket:Object.fromEntries(markets.map(m=>[m,checkedSummary(picks.filter(r=>r.market===m),p.byMarket[m])])),daily};
 });
 const commonTruth=assessThreePlanCommonTruth(plans),complete=commonTruth.status==='COMMON_TRUTH';
 if(signature(body.commonTruth??null)!==signature(commonTruth)||body.comparisonAvailable!==complete||body.status!==(complete?'RESEARCH_ONLY':plans.every(p=>p.status==='NOT_AVAILABLE')?'NOT_AVAILABLE':'HOLD'))throw Error('abc_preview_status_mismatch');
 return {schema:'ai-matchlab.three-plan-research-preview.v1',startDay:body.startDay,endDay:body.endDay,status:body.status,comparisonAvailable:complete,commonTruth,publicationAuthorized:false,performanceCertified:false,zeroPicksCertified:false,sourceDatasetSignature:datasetSignature,plans};
}
function readPinnedJson(file,sha,maxBytes){
 if(typeof file!=='string'||!path.isAbsolute(file)||!hash(sha))throw Error('abc_preview_pin_required');
 const st=fs.lstatSync(file);
 if(!st.isFile()||st.isSymbolicLink()||st.size>maxBytes)throw Error('abc_preview_file_invalid');
 const bytes=fs.readFileSync(file);
 if(bytes.length>maxBytes||digest(bytes)!==sha)throw Error('abc_preview_file_pin_mismatch');
 return JSON.parse(bytes.toString('utf8'));
}
function validRange(from,to){return validDay(from)&&validDay(to)&&to>=from&&Date.parse(to)-Date.parse(from)<=3659*86400000;}
/** Catalog is a separately pinned operator admission, not a discovery scan.
 * No range-derived filesystem path, fallback, slicing or request-time replay. */
export function readAdmittedResearchCatalog(env=process.env){
 const file=env.AIML_THREE_PLAN_PREVIEW_CATALOG_FILE,sha=env.AIML_THREE_PLAN_PREVIEW_CATALOG_SHA256;
 const c=readPinnedJson(file,sha,2*1024*1024);
 if(c?.schema!=='ai-matchlab.three-plan-research-catalog.v1'||!Array.isArray(c.entries)||c.entries.length>4096)throw Error('abc_preview_catalog_invalid');
 const entries=new Map();
 for(const e of c.entries){
  if(!e||!validRange(e.from,e.to)||!hash(e.sha256)||!hash(e.datasetSignature)||typeof e.file!=='string'||!path.isAbsolute(e.file))throw Error('abc_preview_catalog_entry_invalid');
  const key=e.from+'|'+e.to;
  if(entries.has(key))throw Error('abc_preview_catalog_duplicate_range');
  entries.set(key,{from:e.from,to:e.to,file:e.file,sha256:e.sha256,datasetSignature:e.datasetSignature});
 }
 return entries;
}
function readCatalogEntry(entry){
 const d=readPinnedJson(entry.file,entry.sha256,16*1024*1024);
 const p=projectThreePlanResearchPreview(d);
 if(p.startDay!==entry.from||p.endDay!==entry.to||d.datasetSignature!==entry.datasetSignature)throw Error('abc_preview_catalog_binding_mismatch');
 return d;
}
/** Compose only fully admitted daily bytes; never run selectors or Git here.
 * Preserve all original row provenance and distinguish the derived report
 * signature from a replayed multi-day report signature. */
export function composeAdmittedResearchDays(days,from,to){
 if(!validRange(from,to)||!Array.isArray(days)||days.length!==(Date.parse(to)-Date.parse(from))/86400000+1||days.length>366)throw Error('abc_composition_range_invalid');
 const sources=days.map((d,i)=>{
  const day=new Date(Date.parse(from)+i*86400000).toISOString().slice(0,10);
  const p=projectThreePlanResearchPreview(d);
  if(p.startDay!==day||p.endDay!==day)throw Error('abc_composition_day_mismatch');
  return {date:day,datasetSignature:d.datasetSignature,sourceReportSignature:d.sourceReportSignature};
 });
 const plans=labels.map((label,i)=>{
  const parts=days.map(d=>d.plans[i]),id=['market-selected-plan-a','common-match-plan-b','shadow-plan-c'][i];
  if(parts.some(p=>p.id!==id))throw Error('abc_composition_plan_identity');
  const sourceReportSignature=signature({schema:'ai-matchlab.three-plan-composed-plan.v1',id,sources:parts.map((p,n)=>({date:sources[n].date,datasetSignature:sources[n].datasetSignature,sourceReportSignature:p.sourceReportSignature}))});
  if(parts.some(p=>p.status!=='RESEARCH_ONLY'))return {id,label,status:parts.every(p=>p.status==='NOT_AVAILABLE')?'NOT_AVAILABLE':'HOLD',summary:null,byMarket:null,picks:null,daily:null,sourceReportSignature};
  const picks=parts.flatMap(p=>p.picks),seen=new Set(),dateById=new Map();
  for(const r of picks){
   const slot=r.canonicalMatchId+'|'+r.market;
   if(seen.has(slot)||(dateById.has(r.canonicalMatchId)&&dateById.get(r.canonicalMatchId)!==r.date))throw Error('abc_composition_duplicate_identity');
   seen.add(slot);dateById.set(r.canonicalMatchId,r.date);
  }
  return {id,label,status:'RESEARCH_ONLY',summary:summary(picks),byMarket:Object.fromEntries(markets.map(m=>[m,summary(picks.filter(r=>r.market===m))])),picks,daily:parts.flatMap(p=>p.daily),sourceReportSignature};
 });
 const matches=new Map(),truthById=new Map(),dateById=new Map();
 for(const p of plans)for(const r of p.picks??[]){
  const body={date:r.date,canonicalMatchId:r.canonicalMatchId,terminalStatus:r.terminalStatus,finalScore:r.finalScore,finalResultProvenance:r.finalResultProvenance,truthSourceSignature:r.truthSourceSignature};
  const key=signature(body),id=r.canonicalMatchId;
  if(dateById.has(id)&&dateById.get(id)!==r.date)throw Error('abc_composition_duplicate_identity');
  dateById.set(id,r.date);
  if(truthById.has(id)&&truthById.get(id)!==key)throw Error('abc_composition_truth_conflict');
  truthById.set(id,key);matches.set(key,body);
 }
 const commonTruth=assessThreePlanCommonTruth(plans),complete=commonTruth.status==='COMMON_TRUTH';
 const composition={schema:'ai-matchlab.three-plan-daily-composition.v1',sources};
 const body={schema:'ai-matchlab.three-plan-research-dataset.v1',startDay:from,endDay:to,status:complete?'RESEARCH_ONLY':plans.every(p=>p.status==='NOT_AVAILABLE')?'NOT_AVAILABLE':'HOLD',comparisonAvailable:complete,commonTruth,publicationAuthorized:false,performanceCertified:false,zeroPicksCertified:false,sourceReportSignature:signature(composition),composition,plans,matchResults:[...matches.values()]};
 const d={...body,datasetSignature:signature(body)};
 projectThreePlanResearchPreview(d);
 return d;
}
export function readAdmittedResearchDataset(env=process.env,from,to){
 const catalogConfigured=env.AIML_THREE_PLAN_PREVIEW_CATALOG_FILE!==undefined||env.AIML_THREE_PLAN_PREVIEW_CATALOG_SHA256!==undefined;
 if(catalogConfigured){
  if(!validRange(from,to))throw Error('abc_preview_catalog_range_required');
  const catalog=readAdmittedResearchCatalog(env),entry=catalog.get(from+'|'+to);
  if(entry)return readCatalogEntry(entry);
  if(from===to||env.AIML_THREE_PLAN_PREVIEW_COMPOSITION_ENABLED!=='1'||Date.parse(to)-Date.parse(from)>365*86400000)return null;
  const entries=[];
  for(let n=Date.parse(from);n<=Date.parse(to);n+=86400000){
   const day=new Date(n).toISOString().slice(0,10),e=catalog.get(day+'|'+day);
   if(!e)return null;
   entries.push(e);
  }
  const days=[];let totalBytes=0;
  for(const e of entries){
   totalBytes+=fs.lstatSync(e.file).size;
   if(totalBytes>64*1024*1024)throw Error('abc_composition_size_limit');
   days.push(readCatalogEntry(e));
  }
  return composeAdmittedResearchDays(days,from,to);
 }
 const dataset=readPinnedJson(env.AIML_THREE_PLAN_PREVIEW_FILE,env.AIML_THREE_PLAN_PREVIEW_SHA256,16*1024*1024);
 const p=projectThreePlanResearchPreview(dataset);
 if(from!==undefined&&(p.startDay!==from||p.endDay!==to))return null;
 return dataset;
}
export function readAdmittedResearchPreview(env=process.env,from,to){
 const d=readAdmittedResearchDataset(env,from,to);
 return d===null?null:projectThreePlanResearchPreview(d);
}
export function createThreePlanResearchPreviewHandler({enabled,read=(from,to)=>readAdmittedResearchPreview(process.env,from,to)}){
 return (req,res)=>{
  res.set('Cache-Control','no-store');res.set('X-Content-Type-Options','nosniff');
  if(!enabled())return res.status(404).json({ok:false,error:'research_preview_disabled'});
  const {from,to}=req.query;
  if(Object.keys(req.query).some(k=>!['from','to'].includes(k))||!validRange(from,to))return res.status(400).json({ok:false,error:'invalid_research_range'});
  try{
   const preview=read(from,to);
   if(!preview||preview.startDay!==from||preview.endDay!==to)return res.status(404).json({ok:false,error:'research_range_unavailable'});
   return res.json(preview);
  }catch{return res.status(503).json({ok:false,status:'HOLD',error:'research_preview_unavailable',publicationAuthorized:false});}
 };
}

/** Separate explicit download admission. Exact displayed signature required.
 * No request-time Git replay, no trust config in browser, no arbitrary path. */
export function createThreePlanResearchDownloadHandler({enabled,read=(from,to)=>readAdmittedResearchDataset(process.env,from,to)}){
 let busy=false;
 return async(req,res)=>{
  res.set('Cache-Control','no-store');res.set('X-Content-Type-Options','nosniff');
  if(!enabled())return res.status(404).json({ok:false,error:'research_download_disabled'});
  const {from,to,format,datasetSignature}=req.query;
  if(Object.keys(req.query).some(k=>!['from','to','format','datasetSignature'].includes(k))||!validRange(from,to)||!['json','csv','xlsx'].includes(format)||!hash(datasetSignature))return res.status(400).json({ok:false,error:'invalid_research_download'});
  if(busy)return res.status(429).json({ok:false,error:'research_download_busy'});
  busy=true;
  try{
   const d=read(from,to);
   if(!d)return res.status(404).json({ok:false,error:'research_range_unavailable'});
   const preview=projectThreePlanResearchPreview(d);
   if(preview.startDay!==from||preview.endDay!==to)return res.status(404).json({ok:false,error:'research_range_unavailable'});
   if(d.datasetSignature!==datasetSignature)return res.status(409).json({ok:false,error:'research_dataset_changed'});
   const e=await serializeThreePlanPublicDownload(d,format);
   res.set('Content-Type',e.contentType);
   res.set('Content-Disposition','attachment; filename="'+e.filename+'"');
   res.set('X-AIML-Dataset-SHA256',d.datasetSignature);
   res.set('X-AIML-Download-SHA256',e.datasetSignature);
   res.set('X-AIML-Publication-Authorized','false');
   return res.status(200).send(e.bytes);
  }catch{return res.status(503).json({ok:false,status:'HOLD',error:'research_download_unavailable',publicationAuthorized:false});}
  finally{busy=false;}
 };
}
