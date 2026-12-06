import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {validateProductionRecord} from '../value/unified-production-journal.js';
import {resolveDataPath} from '../storage/data-root.js';
import {ensurePlanAObservationDay} from '../value/plan-a-observation.js';
import {projectUnifiedProduction} from '../value/unified-production-journal.js';
const day='2026-12-06', id='6b24940b35e03b7fd9aacd5e70f50cbdc862eea8e58e6d5f288078cdd4aa1a34';
const root=process.argv[2];assert.ok(root,'recovery artifact directory required');
const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json')));
assert.equal(String(manifest.runId),'47605549718');assert.equal(manifest.dayKey,day);assert.equal(manifest.publicationApproved,false);
const relative='data/value-unified/'+day+'/observations/'+id+'.json';
const entry=manifest.files.find(f=>f.path===relative);assert.ok(entry);
const bytes=fs.readFileSync(path.join(root,relative));assert.equal(bytes.length,entry.bytes);
assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),entry.sha256);
const record=validateProductionRecord(JSON.parse(bytes),day);assert.equal(record.recordSignature,id);
assert.deepEqual(Object.fromEntries(Object.entries(record.plans).map(([k,v])=>[k,v.picks.length])),{A:14,A2:14,B:1,B2:1});
const projection=projectUnifiedProduction(day,[record],{readiness:record.readiness});
assert.equal(projection.count,7);assert.equal(projection.analysisComplete,false);
const destination=resolveDataPath('value-unified',day,'observations',id+'.json');
const valueFile=resolveDataPath('value',day+'.json');
const valueBytes=Buffer.from(JSON.stringify(record.plans.A,null,2)+'\n');
for(const [file,raw] of [[destination,bytes],[valueFile,valueBytes]])if(fs.existsSync(file))assert.ok(fs.readFileSync(file).equals(raw),'existing artifact conflict: '+file);
if(!process.argv.includes('--apply')){console.log(JSON.stringify({status:'VERIFIED',recordSignature:id,count:projection.count,analysisComplete:false,productionWrites:0}));process.exit(0);}
for(const [file,raw] of [[destination,bytes],[valueFile,valueBytes]]){fs.mkdirSync(path.dirname(file),{recursive:true});if(!fs.existsSync(file))fs.writeFileSync(file,raw,{flag:'wx'});}
const frozen=ensurePlanAObservationDay(day,record.plans.A,{sourcePath:relative,provenance:{kind:'signed_record_recovery',recordSignature:id,originalObservedAt:record.observation.generatedAt}});
assert.equal(frozen.ok,true);assert.equal(frozen.conflict,false);
console.log(JSON.stringify({status:'RECOVERED_LOCAL',recordSignature:id,count:projection.count,analysisComplete:false,publicationApproved:false}));
