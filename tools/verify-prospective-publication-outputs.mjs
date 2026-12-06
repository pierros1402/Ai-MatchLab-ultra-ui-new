// Read-only prospective publication boundary. No writer or resume authority.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {validateProductionProjection} from '../engine-v1/value/unified-production-journal.js';

const hash=value=>createHash('sha256').update(value).digest('hex');
export function verifyProspectivePublicationOutputs(day,{readBytes=p=>fs.readFileSync(p)}={}){
 if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day)throw Error('invalid_publication_boundary_day');
 const outputs={};
 function read(p){
  const bytes=readBytes(p);
  if(!(bytes instanceof Uint8Array))throw Error('publication_output_unavailable:'+p);
  outputs[p]=hash(bytes);
  const body=JSON.parse(Buffer.from(bytes).toString('utf8'));
  if(!body||typeof body!=='object'||Array.isArray(body)||body.date!==day||body.ok===false)throw Error('publication_output_invalid:'+p);
  return body;
 }
 const projection=validateProductionProjection(read(`data/value-unified/${day}/public-plan.json`),day);
 const comparison=read(`data/value-comparison/${day}.json`);
 const published=validateProductionProjection(comparison.unifiedPlan,day);
 // Comparison may add readiness metadata, but cannot change the actual selections,
 // settlement, or record provenance represented by the standalone projection.
 for(const field of ['picks','records','count','summary']){
  if(JSON.stringify(projection[field])!==JSON.stringify(published[field]))throw Error('publication_projection_mismatch:'+field);
 }
 if(comparison.ok!==true)throw Error('publication_comparison_not_ok');
 for(const id of ['A','A2','B','B2']){
  const direct=read(`data/value-plans/${day}/plan-${id.toLowerCase()}.json`);
  const compared=comparison.plans?.[id];
  const count=compared?.summary?.picks;
  if(!Array.isArray(direct.picks)||direct.count!==direct.picks.length||!Number.isInteger(count)||count!==direct.count||!Array.isArray(compared?.picks)||compared.picks.length!==count)throw Error('publication_plan_count_mismatch:'+id);
 }
 return {ok:true,day,stage:'unified_comparison_verified',outputs,publicationAuthorized:false,resumeAuthorized:false};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 console.log(JSON.stringify(verifyProspectivePublicationOutputs(process.argv[2])));
}
