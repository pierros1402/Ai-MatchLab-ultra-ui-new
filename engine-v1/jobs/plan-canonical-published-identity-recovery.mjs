import fs from "node:fs";
import path from "node:path";
import {retainPublishedFixtureIdentity} from "../core/retain-published-fixture-identity.mjs";
import {assertCanonicalStatusCoherence} from "../core/canonical-status-coherence.js";

// Plan against a complete day before any write. Only exact published identity
// retention is permitted; no fixture deletion, score rewrite or Value mutation.
export function planCanonicalPublishedIdentityRecovery({dayKey,canonicalDir,snapshotFile}){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(dayKey))throw Error("invalid_recovery_day");
 if(!fs.existsSync(snapshotFile))return {changes:[],retained:[],unresolved:[]};
 const read=p=>JSON.parse(fs.readFileSync(p,"utf8"));
 const snapshot=read(snapshotFile);
 const publishedFixtures=Array.isArray(snapshot)?snapshot:snapshot.fixtures;
 if(!Array.isArray(publishedFixtures))throw Error("invalid_published_fixture_inventory");
 const partitions=fs.readdirSync(canonicalDir).filter(f=>f.endsWith(".json")).sort().map(name=>{
  const file=path.join(canonicalDir,name);
  if(!fs.lstatSync(file).isFile())throw Error("invalid_canonical_partition");
  const raw=fs.readFileSync(file,"utf8"),payload=JSON.parse(raw);
  if(payload.dayKey!==dayKey||payload.leagueSlug!==name.slice(0,-5)||!Array.isArray(payload.fixtures)||payload.fixtures.some(r=>r.dayKey!==dayKey||r.leagueSlug!==payload.leagueSlug))throw Error("invalid_canonical_partition:"+name);
  return {file,raw,payload};
 });
 const result=retainPublishedFixtureIdentity({dayKey,publishedFixtures,currentFixtures:partitions.flatMap(p=>p.payload.fixtures)});
 const changes=[];
 let offset=0;
 for(const p of partitions){
  const fixtures=result.rows.slice(offset,offset+p.payload.fixtures.length);
  offset+=fixtures.length;
  if(fixtures.every((r,i)=>r===p.payload.fixtures[i]))continue;
  const payload={...p.payload,fixtures};
  assertCanonicalStatusCoherence(payload,{path:p.file});
  changes.push({file:p.file,raw:p.raw,next:JSON.stringify(payload,null,2)+"\n"});
 }
 return {changes,retained:result.retained,unresolved:result.unresolved};
}
