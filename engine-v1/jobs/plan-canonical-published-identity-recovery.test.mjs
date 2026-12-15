import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {recoverCanonicalPublishedIdentity,planCanonicalPublishedIdentityRecovery} from "./plan-canonical-published-identity-recovery.mjs";

const dayKey="2026-12-13";
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"identity-recovery-test-"));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const canonicalDir=path.join(dir,"canonical");fs.mkdirSync(canonicalDir);
 const snapshotFile=path.join(dir,"published.json");
 const published=[],current=[];
 for(const suffix of ["a","b","c"]){
  const old={canonicalId:"old-"+suffix,matchId:"old-"+suffix,dayKey,leagueSlug:"test."+suffix,kickoffUtc:dayKey+"T12:00:00Z",providerIds:{flashscore:"event-"+suffix},providerTeamIds:{flashscore:{home:"h-"+suffix,away:"a-"+suffix}},status:"STATUS_SCHEDULED"};
  const next={...old,canonicalId:"new-"+suffix,matchId:"new-"+suffix,canonicalAliases:[old.canonicalId],providerIds:{...old.providerIds,espn:"espn-"+suffix}};
  published.push(old);current.push(next);
  fs.writeFileSync(path.join(canonicalDir,old.leagueSlug+".json"),JSON.stringify({dayKey,leagueSlug:old.leagueSlug,count:1,fixtures:[next]},null,2)+"\n");
 }
 fs.writeFileSync(snapshotFile,JSON.stringify(published));
 const inventory=()=>Object.fromEntries(fs.readdirSync(canonicalDir).sort().map(f=>[f,fs.readFileSync(path.join(canonicalDir,f),"utf8")]));
 return {options:{dayKey,canonicalDir,snapshotFile},inventory,published,current};
}
test("actual recovery preserves complete membership and is idempotent",t=>{
 const {options,inventory}=fixture(t);const before=inventory();
 assert.equal(planCanonicalPublishedIdentityRecovery(options).changes.length,3);
 assert.deepEqual(inventory(),before);
 assert.equal(recoverCanonicalPublishedIdentity(options).changedFiles,3);
 const after=inventory();
 assert.deepEqual(recoverCanonicalPublishedIdentity(options),{retained:[],unresolved:[],changedFiles:0});
 assert.deepEqual(inventory(),after);
});
for(const failAt of [1,2,3])test("atomic rename failure "+failAt+" rolls back exact original bytes",t=>{
 const {options,inventory}=fixture(t),before=inventory();
 const original=fs.renameSync;let writes=0;
 t.mock.method(fs,"renameSync",(from,to)=>{
  if(String(from).endsWith(".next")&&++writes===failAt)throw Error("injected_rename_failure");
  return original(from,to);
 });
 assert.throws(()=>recoverCanonicalPublishedIdentity(options),/injected_rename_failure/);
 assert.equal(writes,failAt);
 assert.deepEqual(inventory(),before);
});
test("unresolved published identity blocks partial recovery before any write",t=>{
 const {options,inventory,current}=fixture(t);
 const file=path.join(options.canonicalDir,"test.c.json");
 fs.writeFileSync(file,JSON.stringify({dayKey,leagueSlug:"test.c",fixtures:[{...current[2],canonicalAliases:[]}]}));
 const before=inventory();
 assert.throws(()=>recoverCanonicalPublishedIdentity(options),/canonical_identity_recovery_unresolved/);
 assert.deepEqual(inventory(),before);
});
test("source drift during apply rolls back earlier writes without overwriting concurrent bytes",t=>{
 const {options,inventory}=fixture(t),before=inventory();
 const original=fs.renameSync;
 const second=path.join(options.canonicalDir,"test.b.json");
 const concurrent=before["test.b.json"]+"\n";
 let injected=false;
 t.mock.method(fs,"renameSync",(from,to)=>{
  const result=original(from,to);
  if(!injected&&String(from).endsWith(".next")){injected=true;fs.writeFileSync(second,concurrent);}
  return result;
 });
 assert.throws(()=>recoverCanonicalPublishedIdentity(options),/canonical_identity_recovery_source_drift/);
 assert.deepEqual(inventory(),{...before,"test.b.json":concurrent});
});
test("rollback failure preserves staged original evidence and fails closed",t=>{
 const {options,inventory}=fixture(t),before=inventory();
 const original=fs.renameSync;let writes=0;
 t.mock.method(fs,"renameSync",(from,to)=>{
  if(String(from).endsWith(".next")&&++writes===2)throw Error("injected_apply_failure");
  if(String(from).endsWith(".original"))throw Error("injected_rollback_failure");
  return original(from,to);
 });
 assert.throws(()=>recoverCanonicalPublishedIdentity(options),/canonical_identity_recovery_rollback_failed/);
 const dirs=fs.readdirSync(options.canonicalDir).filter(x=>x.startsWith(".identity-recovery-"));
 assert.equal(dirs.length,1);
 assert.equal(fs.readFileSync(path.join(options.canonicalDir,dirs[0],"0.original"),"utf8"),before["test.a.json"]);
});
