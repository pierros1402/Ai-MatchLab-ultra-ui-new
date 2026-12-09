import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {verifyThreePlanResearchTrustAdmission} from '../value/three-plan-research-report-trust.js';
import {loadThreePlanResearchApiConfig} from '../api/three-plan-research.js';
import {buildThreePlanResearchCatalogCandidate,materializeThreePlanResearchCatalogCandidate,materializeThreePlanResearchCatalogGeneration} from '../value/three-plan-research-report-catalog-producer.js';

function within(parent,child){
 const rel=path.relative(parent,child);
 return rel===''||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel));
}
/** Operator entry point. Configuration and output boundary come only from
 * explicit local environment pins, not arbitrary CLI filesystem paths. */
export function runThreePlanResearchCatalog({args=[],env=process.env,loadConfig=loadThreePlanResearchApiConfig,verifyTrust=verifyThreePlanResearchTrustAdmission}={}){
 if(env.AIML_THREE_PLAN_CATALOG_PRODUCER_ENABLED!=='1')return {status:'DISABLED',publicationAuthorized:false};
 if(args.length!==3||!['check','materialize','scheduled'].includes(args[0]))throw Error('abc_catalog_cli_arguments_invalid');
 const [mode,from,to]=args;
 if(mode!=='check'&&env.AIML_THREE_PLAN_CATALOG_MATERIALIZE_ENABLED!=='1')throw Error('abc_catalog_cli_write_not_authorized');
 if(mode==='scheduled'&&env.AIML_THREE_PLAN_CATALOG_SCHEDULED_ENABLED!=='1')return {status:'DISABLED',publicationAuthorized:false};
 const config=loadConfig(env);
 const trust=verifyTrust(config,env);
 const base=env.AIML_THREE_PLAN_CATALOG_OUTPUT_BASE;
 if(typeof base!=='string'||!path.isAbsolute(base)||path.resolve(base)!==base||fs.realpathSync(base)!==base||!fs.statSync(base).isDirectory())throw Error('abc_catalog_cli_output_base_invalid');
 for(const root of [config.root,config.repoRoot]){
  if(typeof root!=='string'||!path.isAbsolute(root))throw Error('abc_catalog_cli_config_root_invalid');
  const real=fs.realpathSync(root);
  if(within(real,base)||within(base,real))throw Error('abc_catalog_cli_output_overlap');
 }
 const valid=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
 if(!valid(from)||!valid(to)||to<from||Date.parse(to)-Date.parse(from)>365*86400000)throw Error('abc_catalog_cli_range_invalid');
 const outputRoot=path.join(base,'research-'+from+'_'+to);
 const options={config,from,to,outputRoot};
 if(mode==='scheduled')return {...materializeThreePlanResearchCatalogGeneration({config,from,to,base}),trust};
 if(mode==='materialize')return {...materializeThreePlanResearchCatalogCandidate(options),trust};
 const c=buildThreePlanResearchCatalogCandidate(options);
 return {status:c.status,blocked:c.blocked,days:c.days.map(d=>d.entry),catalog:c.catalog?{file:c.catalog.file,sha256:c.catalog.sha256}:null,trust,publicationAuthorized:false};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const result=runThreePlanResearchCatalog({args:process.argv.slice(2)});
  console.log(JSON.stringify(result));
  if(result.status==='HOLD')process.exitCode=2;
 }catch(error){
  console.error(JSON.stringify({status:'HOLD',reason:String(error?.message||error),publicationAuthorized:false}));
  process.exitCode=1;
 }
}
