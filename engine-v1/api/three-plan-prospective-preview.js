import fs from 'node:fs';
import path from 'node:path';
import {digest,signature} from '../value/unified-shadow.js';

const labels=['Plan A','Plan B','Plan C'];
const markets=['OU25','BTTS','1X2'];
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const validDay=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const safeText=x=>typeof x==='string'&&x.trim().length>0&&x.length<=256&&!/[\x00-\x1f\x7f]/.test(x);
const summary=rows=>({picks:rows.length,uniqueMatches:new Set(rows.map(r=>r.canonicalMatchId)).size,wins:0,losses:0,settled:0,voids:0,unresolved:rows.length,hitRate:null});

/** Explicit operator-pinned research artifact only. No request-time Git,
 * candidate discovery, publication, settlement or independent time claim. */
export function projectPinnedProspectivePreview(custody,day){
 const {custodySignature,...c}=custody??{};
 if(!validDay(day)||!hash(custodySignature)||signature(c)!==custodySignature||c.schema!=='ai-matchlab.three-plan-prospective-custody.v1'||c.status!=='GIT_CUSTODY_VERIFIED_RESEARCH_ONLY'||c.day!==day||c.publicationAuthorized!==false||c.independentTrustedTimestamp!==false||! /^[a-f0-9]{40}$/.test(c.head||'')||!Array.isArray(c.proofs)||c.proofs.length!==3||c.proofs.some(p=>p.status!=='ORIGINAL_GIT_BYTES_VERIFIED'||p.head!==c.head||p.publicationAuthorized!==false||p.independentTrustedTimestamp!==false))throw Error('prospective_custody_invalid');
 const {projectionSignature,...p}=c.projection??{};
 if(!hash(projectionSignature)||signature(p)!==projectionSignature||p.schema!=='ai-matchlab.three-plan-prospective-candidate.v1'||p.date!==day||p.status!=='RESEARCH_CANDIDATE'||p.publicationAuthorized!==false||p.performanceCertified!==false||p.zeroPicksCertified!==false||p.independentTrustedTimestamp!==false||!Array.isArray(p.plans)||p.plans.length!==3)throw Error('prospective_projection_invalid');
 const plans=p.plans.map((plan,i)=>{
  if(plan.label!==labels[i]||plan.status!=='RESEARCH_ONLY'||!Array.isArray(plan.picks)||plan.picks.length>10000)throw Error('prospective_plan_invalid');
  const seen=new Set(),picks=plan.picks.map(row=>{
   const slot=row.canonicalMatchId+'|'+row.market;
   if(row.date!==day||row.plan!==labels[i]||!/^cid_[A-Za-z0-9_]+$/.test(row.canonicalMatchId||'')||seen.has(slot)||!markets.includes(row.market)||!({OU25:['over','under'],BTTS:['yes','no'],'1X2':['home','draw','away']}[row.market]).includes(String(row.pick).toLowerCase())||!Number.isFinite(Date.parse(row.kickoffUtc))||row.result!=='UNRESOLVED'||row.finalScore!==null||![row.homeTeam,row.awayTeam,row.leagueSlug,row.leagueName].every(safeText)||row.modelScoreKind!==(i===0?'SINGLE_SOURCE':'SEPARATE_SOURCE_SCORES')||!Array.isArray(row.modelScores)||!(i===0?[1]:i===1?[4]:[2,4]).includes(row.modelScores.length)||!row.modelScores.every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1))throw Error('prospective_row_invalid');
   seen.add(slot);
   return {date:day,plan:labels[i],canonicalMatchId:row.canonicalMatchId,market:row.market,pick:row.pick,kickoffUtc:row.kickoffUtc,homeTeam:row.homeTeam,awayTeam:row.awayTeam,leagueSlug:row.leagueSlug,leagueName:row.leagueName,modelScores:[...row.modelScores],modelScoreKind:row.modelScoreKind,result:'UNRESOLVED',finalScore:null};
  });
  const s=summary(picks),byMarket=Object.fromEntries(markets.map(m=>[m,summary(picks.filter(r=>r.market===m))]));
  if(signature(s)!==signature(plan.summary)||signature(byMarket)!==signature(plan.byMarket)||c.proofs[i].count!==picks.length)throw Error('prospective_accounting_mismatch');
  const commonMatchCount=i===1?plan.commonMatchCount:null;
  if(i===1&&(!Number.isSafeInteger(commonMatchCount)||commonMatchCount<s.uniqueMatches))throw Error('prospective_common_count_invalid');
  return {label:labels[i],status:'RESEARCH_ONLY',picks,summary:s,byMarket,commonMatchCount};
 });
 return {schema:'ai-matchlab.three-plan-prospective-preview.v1',date:day,status:'RESEARCH_ONLY',publicationAuthorized:false,performanceCertified:false,zeroPicksCertified:false,independentTrustedTimestamp:false,sourceProjectionSignature:projectionSignature,plans};
}
export function readPinnedProspectivePreview(env,day){
 const file=env.AIML_THREE_PLAN_PROSPECTIVE_FILE,sha=env.AIML_THREE_PLAN_PROSPECTIVE_SHA256;
 if(file===undefined&&sha===undefined)return null;
 if(typeof file!=='string'||!path.isAbsolute(file)||!hash(sha))throw Error('prospective_pin_required');
 const st=fs.lstatSync(file);
 if(!st.isFile()||st.isSymbolicLink()||st.size>16*1024*1024)throw Error('prospective_file_invalid');
 const bytes=fs.readFileSync(file);
 if(bytes.length>16*1024*1024||digest(bytes)!==sha)throw Error('prospective_pin_mismatch');
 const custody=JSON.parse(bytes.toString('utf8'));
 if(custody.day!==day)return null;
 return projectPinnedProspectivePreview(custody,day);
}
export function createThreePlanProspectivePreviewHandler({enabled,read=day=>readPinnedProspectivePreview(process.env,day)}){
 return (req,res)=>{
  res.set('Cache-Control','no-store');res.set('X-Content-Type-Options','nosniff');
  if(!enabled())return res.status(404).json({ok:false,error:'prospective_preview_disabled'});
  const day=req.query.date;
  if(Object.keys(req.query).some(k=>k!=='date')||!validDay(day))return res.status(400).json({ok:false,error:'invalid_prospective_day'});
  try{
   const p=read(day);
   if(!p||p.date!==day)return res.status(404).json({ok:false,error:'prospective_day_unavailable'});
   return res.json(p);
  }catch{return res.status(503).json({ok:false,status:'HOLD',error:'prospective_preview_unavailable',publicationAuthorized:false});}
 };
}
