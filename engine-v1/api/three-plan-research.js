import fs from 'node:fs';
import path from 'node:path';
import {digest} from '../value/unified-shadow.js';
import {buildThreePlanResearchExport} from '../value/three-plan-research-report-export.js';

/** Operator-supplied, hash-pinned local configuration; never accept trust roots,
 * paths, receipts or checkpoint anchors from HTTP request data. */
export function loadThreePlanResearchApiConfig(env=process.env){
 const file=env.AIML_THREE_PLAN_RESEARCH_CONFIG_FILE,sha=env.AIML_THREE_PLAN_RESEARCH_CONFIG_SHA256;
 if(typeof file!=='string'||!path.isAbsolute(file)||! /^[a-f0-9]{64}$/.test(sha||''))throw Error('abc_api_config_required');
 const st=fs.lstatSync(file);
 if(!st.isFile()||st.isSymbolicLink()||st.size>16*1024*1024)throw Error('abc_api_config_invalid');
 const bytes=fs.readFileSync(file);
 if(digest(bytes)!==sha)throw Error('abc_api_config_pin_mismatch');
 const config=JSON.parse(bytes.toString('utf8'));
 if(config.schema!=='ai-matchlab.three-plan-research-api-config.v1'||!path.isAbsolute(config.root||'')||!path.isAbsolute(config.repoRoot||'')||!config.authority||!config.anchorsByPlan||config.expectedRepository!=='pierros1402/Ai-MatchLab-ultra-ui-new')throw Error('abc_api_config_scope_invalid');
 return config;
}
function dateMs(day){
 if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day))return NaN;
 const n=Date.parse(day+'T00:00:00Z');
 return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===day?n:NaN;
}
export function createThreePlanResearchHandler({enabled,authorize,loadConfig=loadThreePlanResearchApiConfig}){
 let busy=false;
 return async(req,res)=>{
  res.set('Cache-Control','no-store');
  if(!enabled())return res.status(404).json({ok:false,error:'research_endpoint_disabled'});
  if(!authorize(req,res))return;
  const {from,to,format='json'}=req.query;
  const start=dateMs(from),end=dateMs(to);
  if(Object.keys(req.query).some(k=>!['from','to','format'].includes(k))||!Number.isFinite(start)||!Number.isFinite(end)||end<start||end-start>30*86400000||!['json','csv','xlsx'].includes(format))return res.status(400).json({ok:false,error:'invalid_research_range_or_format'});
  if(busy)return res.status(429).json({ok:false,error:'research_export_busy'});
  busy=true;
  try{
   const config=loadConfig();
   const anchorsByPlan=Object.fromEntries(['A','B','C'].map(k=>{
    const anchors=config.anchorsByPlan[k]??[];
    if(!Array.isArray(anchors))throw Error('abc_api_anchor_config_invalid');
    return [k,anchors.filter(a=>typeof a?.day==='string'&&a.day>=from&&a.day<=to)];
   }));
   const e=await buildThreePlanResearchExport({root:config.root,repoRoot:config.repoRoot,startDay:from,endDay:to,anchorsByPlan,authority:config.authority,expectedRepository:config.expectedRepository},format);
   res.set('Content-Type',e.contentType);
   res.set('X-AIML-Dataset-SHA256',e.datasetSignature);
   res.set('X-AIML-Publication-Authorized','false');
   res.set('X-Content-Type-Options','nosniff');
   if(format!=='json')res.set('Content-Disposition','attachment; filename="'+e.filename+'"');
   return res.status(200).send(e.bytes);
  }catch{
   return res.status(503).json({ok:false,status:'HOLD',error:'research_evidence_unavailable',publicationAuthorized:false});
  }finally{busy=false;}
 };
}
