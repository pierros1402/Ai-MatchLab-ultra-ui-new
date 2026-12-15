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

/** Requires the existing shared writer lock. Per-file atomic replacement with
 * compensating rollback for synchronous failures, not a crash-atomic transaction. */
export function recoverCanonicalPublishedIdentity(options){
 const plan=planCanonicalPublishedIdentityRecovery(options);
 if(!plan.changes.length)return {retained:[],unresolved:plan.unresolved,changedFiles:0};
 // An unrelated missing fixture is not permission to change membership.
 if(plan.unresolved.length)throw Error("canonical_identity_recovery_unresolved:"+plan.unresolved.join(","));
 const staging=fs.mkdtempSync(path.join(options.canonicalDir,".identity-recovery-"));
 const applied=[];
 let rollbackFailed=false;
 try {
  for(const [i,change] of plan.changes.entries()){
   if(fs.readFileSync(change.file,"utf8")!==change.raw)throw Error("canonical_identity_recovery_source_drift");
   fs.writeFileSync(path.join(staging,i+".next"),change.next,{flag:"wx"});
   fs.writeFileSync(path.join(staging,i+".original"),change.raw,{flag:"wx"});
  }
  for(const [i,change] of plan.changes.entries()){
   if(fs.readFileSync(change.file,"utf8")!==change.raw)throw Error("canonical_identity_recovery_source_drift");
   fs.renameSync(path.join(staging,i+".next"),change.file);
   applied.push(i);
  }
  const after=planCanonicalPublishedIdentityRecovery(options);
  if(after.changes.length||after.unresolved.length)throw Error("canonical_identity_recovery_not_fixed_point");
  return {retained:plan.retained,unresolved:[],changedFiles:applied.length};
 } catch(error){
  const failures=[];
  for(const i of applied.reverse()){
   try {
    const change=plan.changes[i];
    if(fs.readFileSync(change.file,"utf8")!==change.next)throw Error("rollback_source_drift");
    fs.renameSync(path.join(staging,i+".original"),change.file);
    if(fs.readFileSync(change.file,"utf8")!==change.raw)throw Error("rollback_verification_failed");
   } catch(e){failures.push(e.message);}
  }
  if(failures.length){rollbackFailed=true;throw Error("canonical_identity_recovery_rollback_failed:"+staging+":"+failures.join(","),{cause:error});}
  throw error;
 } finally {
  if(!rollbackFailed)fs.rmSync(staging,{recursive:true,force:true});
 }
}
