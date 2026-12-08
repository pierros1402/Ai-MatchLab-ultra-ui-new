import fs from 'node:fs';
import path from 'node:path';
import {digest} from './unified-shadow.js';
import {buildThreePlanResearchDataset} from './three-plan-research-report-dataset.js';
import {projectThreePlanResearchPreview} from '../api/three-plan-research-preview.js';

const dayMs=day=>typeof day==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isFinite(Date.parse(day+'T00:00:00Z'))&&new Date(day+'T00:00:00Z').toISOString().slice(0,10)===day?Date.parse(day+'T00:00:00Z'):NaN;
/** Read-only replay. No caller-supplied rows, no signer, no publication grant.
 * Build every admitted day before returning any materialization plan. */
export function buildThreePlanResearchCatalogCandidate({config,from,to,outputRoot}){
 const start=dayMs(from),end=dayMs(to);
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<start||end-start>365*86400000||typeof outputRoot!=='string'||!path.isAbsolute(outputRoot)||path.resolve(outputRoot)!==outputRoot)throw Error('abc_catalog_producer_scope_invalid');
 if(!config?.authority||!config.expectedRepository||!config.anchorsByPlan||Object.keys(config.anchorsByPlan).some(k=>!['A','B','C'].includes(k)))throw Error('abc_catalog_producer_config_invalid');
 const days=[],blocked=[];
 let totalBytes=0;
 for(let n=start;n<=end;n+=86400000){
  const day=new Date(n).toISOString().slice(0,10);
  const anchorsByPlan=Object.fromEntries(['A','B','C'].map(k=>{
   const anchors=config.anchorsByPlan[k]??[];
   if(!Array.isArray(anchors))throw Error('abc_catalog_producer_anchors_invalid');
   return [k,anchors.filter(a=>a?.day===day)];
  }));
  const d=buildThreePlanResearchDataset({root:config.root,repoRoot:config.repoRoot,startDay:day,endDay:day,authority:config.authority,expectedRepository:config.expectedRepository,anchorsByPlan});
  const p=projectThreePlanResearchPreview(d);
  if(p.status!=='RESEARCH_ONLY'||p.comparisonAvailable!==true||p.commonTruth.status!=='COMMON_TRUTH'){
   blocked.push({day,status:p.status,reason:p.commonTruth.reason});continue;
  }
  const bytes=Buffer.from(JSON.stringify(d,null,2)+'\n');
  totalBytes+=bytes.length;
  if(bytes.length>16*1024*1024||totalBytes>64*1024*1024)throw Error('abc_catalog_producer_size_limit');
  const file=path.join(outputRoot,day+'-'+d.datasetSignature+'.json');
  days.push({entry:{from:day,to:day,file,sha256:digest(bytes),datasetSignature:d.datasetSignature},bytes});
 }
 if(blocked.length)return {status:'HOLD',blocked,days:[],catalog:null,publicationAuthorized:false};
 const bytes=Buffer.from(JSON.stringify({schema:'ai-matchlab.three-plan-research-catalog.v1',entries:days.map(d=>d.entry)},null,2)+'\n');
 return {status:'RESEARCH_CANDIDATE',blocked:[],days,catalog:{file:path.join(outputRoot,'catalog-'+digest(bytes)+'.json'),sha256:digest(bytes),bytes},publicationAuthorized:false};
}
/** Explicit offline materialization into a new directory only. Never replace
 * existing evidence or update live environment pins. */
export function materializeThreePlanResearchCatalogCandidate(options){
 const candidate=buildThreePlanResearchCatalogCandidate(options);
 return writeThreePlanResearchCatalogCandidate(candidate,options.outputRoot);
}
function writeThreePlanResearchCatalogCandidate(candidate,root){
 if(candidate.status!=='RESEARCH_CANDIDATE')return candidate;
 const parent=path.dirname(root);
 if(fs.realpathSync(parent)!==parent||!fs.statSync(parent).isDirectory())throw Error('abc_catalog_producer_parent_invalid');
 fs.mkdirSync(root,{mode:0o700});
 const written=[];
 try{
  for(const item of [...candidate.days.map(d=>({file:d.entry.file,sha256:d.entry.sha256,bytes:d.bytes})),candidate.catalog]){
   fs.writeFileSync(item.file,item.bytes,{flag:'wx',mode:0o600});written.push(item.file);
   if(digest(fs.readFileSync(item.file))!==item.sha256)throw Error('abc_catalog_producer_readback_mismatch');
  }
  return {status:'RESEARCH_CANDIDATE_MATERIALIZED',days:candidate.days.map(d=>d.entry),catalog:{file:candidate.catalog.file,sha256:candidate.catalog.sha256},publicationAuthorized:false};
 }catch(error){
  for(const file of written.reverse())fs.unlinkSync(file);
  fs.rmdirSync(root);
  throw error;
 }
}

/** Repeated scheduled runs use content-addressed generations, never overwrite
 * a prior catalog, and return UNCHANGED only after byte-exact readback. */
export function materializeThreePlanResearchCatalogGeneration({config,from,to,base}){
 // Use a virtual path for the first pass; bind generation identity to actual
 // daily content hashes, not to the catalog's own absolute file paths.
 const probe=buildThreePlanResearchCatalogCandidate({config,from,to,outputRoot:path.join(base,'probe')});
 if(probe.status!=='RESEARCH_CANDIDATE')return probe;
 const generation=digest(Buffer.from(JSON.stringify(probe.days.map(d=>({date:d.entry.from,sha256:d.entry.sha256})))));
 const root=path.join(base,'research-'+from+'_'+to+'-'+generation);
 const days=probe.days.map(d=>({...d,entry:{...d.entry,file:path.join(root,path.basename(d.entry.file))}}));
 const bytes=Buffer.from(JSON.stringify({schema:'ai-matchlab.three-plan-research-catalog.v1',entries:days.map(d=>d.entry)},null,2)+'\n');
 const candidate={...probe,days,catalog:{file:path.join(root,'catalog-'+digest(bytes)+'.json'),sha256:digest(bytes),bytes}};
 const verifyExisting=()=>{
  if(!fs.lstatSync(root).isDirectory()||fs.realpathSync(root)!==root)throw Error('abc_catalog_generation_root_invalid');
  const items=[...days.map(d=>({file:d.entry.file,sha256:d.entry.sha256,bytes:d.bytes})),candidate.catalog];
  const expected=items.map(x=>path.basename(x.file)).sort();
  if(JSON.stringify(fs.readdirSync(root).sort())!==JSON.stringify(expected))throw Error('abc_catalog_generation_inventory_mismatch');
  for(const x of items){
   const st=fs.lstatSync(x.file);
   if(!st.isFile()||st.isSymbolicLink()||st.size!==x.bytes.length||digest(fs.readFileSync(x.file))!==x.sha256)throw Error('abc_catalog_generation_readback_mismatch');
  }
  return {status:'UNCHANGED',generation,days:days.map(d=>d.entry),catalog:{file:candidate.catalog.file,sha256:candidate.catalog.sha256},publicationAuthorized:false};
 };
 // Exclusive directory creation is the writer admission. Concurrent partial
 // generations fail closed; do not remove or take over another writer's work.
 if(fs.existsSync(root))return verifyExisting();
 return {...writeThreePlanResearchCatalogCandidate(candidate,root),generation};
}
