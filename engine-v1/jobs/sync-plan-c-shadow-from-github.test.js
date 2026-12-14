import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {inspectInterruptedPublication,readPublicationGuard} from "../system-health/runtime-publication-guard.js";
import { validatePlanCShadowSyncPair, inspectPlanCShadowPublication, resumeInterruptedPlanC } from "./sync-plan-c-shadow-from-github.js";
import { planCPredictionSignature } from "../value/plan-c-shadow-export.js";

function pair() {
  const prediction = {
    schema: "ai-matchlab.plan-c-shadow-prediction.v1.2",
    canonicalFixtureId: "cid_test_home_away_20260828",
    day: "2026-08-28",
    kickoffUtc: "2026-08-28T19:00:00.000Z",
    snapshotRetrievedAt: "2026-08-27T08:00:00.000Z",
    predictionCreatedAt: "2026-08-27T09:00:00.000Z",
    identityCategory: "both",
    eloApplied: true,
    planCPick: true,
    baseline: { pOver25: 0.51 },
    adjusted: { pOver25: 0.57 }
  };
  prediction.predictionSignature = planCPredictionSignature(prediction);
  const payload = {
    schema: "ai-matchlab.plan-c-shadow-day.v1",
    ok: true,
    available: true,
    mode: "SHADOW",
    productionEligible: false,
    date: "2026-08-27",
    generatedAt: "2026-08-27T09:01:00.000Z",
    sourcePredictionSetHash: "a".repeat(64),
    count: 1,
    pickCount: 1,
    entries: [{ prediction, settlement: { state: "PENDING", truth: null } }]
  };
  const payloadBuffer = Buffer.from(`${JSON.stringify(payload, null, 2)}\n`, "utf8");
  const audit = {
    schema: "ai-matchlab.plan-c-shadow-build-audit.v1",
    ok: true,
    date: "2026-08-27",
    outputSha256: crypto.createHash("sha256").update(payloadBuffer).digest("hex"),
    count: 1,
    pickCount: 1,
    productionEligible: false
  };
  return { payloadBuffer, auditBuffer: Buffer.from(`${JSON.stringify(audit, null, 2)}\n`, "utf8") };
}

test("commit-pinned Plan C shadow sync validates payload and audit binding", () => {
  const input = pair();
  const result = validatePlanCShadowSyncPair({ dayKey: "2026-08-27", ...input });
  assert.equal(result.count, 1);
  assert.equal(result.pickCount, 1);
  assert.equal(result.payload.productionEligible, false);
});

test("Plan C shadow sync rejects an audit that does not bind the payload", () => {
  const input = pair();
  const audit = JSON.parse(input.auditBuffer.toString("utf8"));
  audit.outputSha256 = "b".repeat(64);
  assert.throws(
    () => validatePlanCShadowSyncPair({
      dayKey: "2026-08-27",
      payloadBuffer: input.payloadBuffer,
      auditBuffer: Buffer.from(JSON.stringify(audit), "utf8")
    }),
    /plan_c_shadow_sync_audit_binding_invalid/u
  );
});


test("Plan C exact replay and stale release rejection preserve the verified shadow directory",async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"aiml-plan-c-order-"));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const day="2026-08-27",repo="pierros1402/Ai-MatchLab-ultra-ui-new",ref="a".repeat(40);
 const input=pair(),v=validatePlanCShadowSyncPair({dayKey:day,...input});
 await fs.writeFile(path.join(root,"plan-c-shadow.json"),input.payloadBuffer);
 await fs.writeFile(path.join(root,"plan-c-shadow-audit.json"),input.auditBuffer);
 await fs.writeFile(path.join(root,"release.json"),JSON.stringify({schema:"ai-matchlab.plan-c-shadow-runtime-release.v1",ok:true,mode:"SHADOW",productionEligible:false,date:day,repo,ref,payloadSha256:v.payloadSha256,auditSha256:v.auditSha256,count:v.count,pickCount:v.pickCount}));
 const check=(payload,audit,source=ref)=>inspectPlanCShadowPublication(root,day,repo,source,validatePlanCShadowSyncPair({dayKey:day,payloadBuffer:payload,auditBuffer:audit}),payload,audit);
 assert.equal(await check(input.payloadBuffer,input.auditBuffer),"replayed");
 const older=Buffer.from(JSON.stringify({...v.payload,generatedAt:"2026-08-27T09:00:00.000Z"}));
 const audit=Buffer.from(JSON.stringify({...v.audit,outputSha256:crypto.createHash("sha256").update(older).digest("hex")}));
 assert.equal(await check(older,audit,"b".repeat(40)),"regression");
 assert.deepEqual(await fs.readFile(path.join(root,"plan-c-shadow.json")),input.payloadBuffer);
 await fs.writeFile(path.join(root,"release.json"),"{}");
 assert.equal(await check(input.payloadBuffer,input.auditBuffer),"unverified");
});


test("Plan C interrupted first release resumes only exact admitted files",{skip:process.platform!=="linux",timeout:15000},async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"aiml-plan-c-crash-"));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const day="2026-08-27",repo="pierros1402/Ai-MatchLab-ultra-ui-new",ref="a".repeat(40);
 const p=pair(),v=validatePlanCShadowSyncPair({dayKey:day,...p});
 const inputs={"plan-c-shadow.json":p.payloadBuffer,"plan-c-shadow-audit.json":p.auditBuffer,"release.json":Buffer.from(JSON.stringify({schema:"ai-matchlab.plan-c-shadow-runtime-release.v1",ok:true,mode:"SHADOW",productionEligible:false,date:day,repo,ref,payloadSha256:v.payloadSha256,auditSha256:v.auditSha256,count:v.count,pickCount:v.pickCount},null,2)+"\n")};
 const target=path.join(root,"runtime-releases","plan-c-shadow",day);
 await fs.mkdir(path.dirname(target),{recursive:true});
 const input={repo,ref,day,mode:"plan-c-shadow",priorFiles:Object.keys(inputs).map(n=>"runtime-releases/plan-c-shadow/"+day+"/"+n)};
 const url=new URL("../system-health/runtime-publication-guard.js",import.meta.url).href;
 const code='const m=await import(process.argv[1]);const fs=await import("node:fs/promises");const path=await import("node:path");const input=JSON.parse(process.argv[3]);const inputs=Object.fromEntries(Object.entries(JSON.parse(process.argv[4])).map(([k,v])=>[k,Buffer.from(v,"base64")]));const t=await m.beginPublication(process.argv[2],input);await m.recordAuxiliaryPublicationAdmission(process.argv[2],t,{...input,inputs});await fs.mkdir(process.argv[5]);await fs.writeFile(path.join(process.argv[5],"plan-c-shadow.json"),inputs["plan-c-shadow.json"]);process.kill(process.pid,"SIGKILL");';
 const child=spawn(process.execPath,["--input-type=module","-e",code,url,root,JSON.stringify(input),JSON.stringify(Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,v.toString("base64")]))),target],{stdio:["ignore","pipe","pipe"]});
 let stderr="";child.stderr.on("data",c=>stderr+=c);
 assert.equal((await once(child,"close"))[1],"SIGKILL",stderr);
 const expected=inspectInterruptedPublication(root);
 assert.equal(expected.state,"GONE");
 const recover=()=>resumeInterruptedPlanC({dataRoot:root,repo,ref,day,inputs,expected});
 await fs.writeFile(path.join(target,"release.json"),"foreign");
 await assert.rejects(recover(),/readback_hold/);
 assert.equal(readPublicationGuard(root).pending,true);
 assert.equal(await fs.readFile(path.join(target,"release.json"),"utf8"),"foreign");
 await fs.unlink(path.join(target,"release.json"));
 const result=await recover();
 assert.equal(result.writes,2);
 for(const [name,bytes] of Object.entries(inputs))assert.deepEqual(await fs.readFile(path.join(target,name)),bytes);
 assert.equal(readPublicationGuard(root).pending,false);
 await assert.rejects(recover(),/ticket_hold/);
});


test("Plan C moved prior release recovers only from the transaction-bound intact backup",{skip:process.platform!=="linux",timeout:15000},async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"aiml-plan-c-backup-"));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const day="2026-08-27",repo="pierros1402/Ai-MatchLab-ultra-ui-new",ref="b".repeat(40);
 const p=pair();
 const old=validatePlanCShadowSyncPair({dayKey:day,...p});
 const payloadBuffer=Buffer.from(JSON.stringify({...old.payload,generatedAt:"2026-08-27T10:01:00.000Z"},null,2)+"\n");
 const auditBuffer=Buffer.from(JSON.stringify({...old.audit,outputSha256:crypto.createHash("sha256").update(payloadBuffer).digest("hex")},null,2)+"\n");
 const next=validatePlanCShadowSyncPair({dayKey:day,payloadBuffer,auditBuffer});
 const release=(v,source)=>Buffer.from(JSON.stringify({schema:"ai-matchlab.plan-c-shadow-runtime-release.v1",ok:true,mode:"SHADOW",productionEligible:false,date:day,repo,ref:source,payloadSha256:v.payloadSha256,auditSha256:v.auditSha256,count:v.count,pickCount:v.pickCount},null,2)+"\n");
 const previous={"plan-c-shadow.json":p.payloadBuffer,"plan-c-shadow-audit.json":p.auditBuffer,"release.json":release(old,"a".repeat(40))};
 const inputs={"plan-c-shadow.json":payloadBuffer,"plan-c-shadow-audit.json":auditBuffer,"release.json":release(next,ref)};
 const base=path.join(root,"runtime-releases","plan-c-shadow"),target=path.join(base,day);
 await fs.mkdir(target,{recursive:true});
 for(const [name,bytes] of Object.entries(previous))await fs.writeFile(path.join(target,name),bytes);
 const input={repo,ref,day,mode:"plan-c-shadow",priorFiles:Object.keys(inputs).map(n=>"runtime-releases/plan-c-shadow/"+day+"/"+n)};
 const url=new URL("../system-health/runtime-publication-guard.js",import.meta.url).href;
 const code='const m=await import(process.argv[1]);const fs=await import("node:fs/promises");const path=await import("node:path");const input=JSON.parse(process.argv[3]);const inputs=Object.fromEntries(Object.entries(JSON.parse(process.argv[4])).map(([k,v])=>[k,Buffer.from(v,"base64")]));const t=await m.beginPublication(process.argv[2],input);const backupName=".backup-"+input.day+"-"+t.token;await m.recordAuxiliaryPublicationAdmission(process.argv[2],t,{...input,inputs,backupName});await fs.rename(process.argv[5],path.join(path.dirname(process.argv[5]),backupName));process.kill(process.pid,"SIGKILL");';
 const child=spawn(process.execPath,["--input-type=module","-e",code,url,root,JSON.stringify(input),JSON.stringify(Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,v.toString("base64")]))),target],{stdio:["ignore","pipe","pipe"]});
 let stderr="";child.stderr.on("data",c=>stderr+=c);
 assert.equal((await once(child,"close"))[1],"SIGKILL",stderr);
 const expected=inspectInterruptedPublication(root);
 assert.equal(expected.state,"GONE");
 const backup=path.join(base,".backup-"+day+"-"+expected.token);
 const recover=()=>resumeInterruptedPlanC({dataRoot:root,repo,ref,day,inputs,expected});
 const other=path.join(base,"unbound-backup");
 await fs.rename(backup,other);
 await assert.rejects(recover(),/readback_hold/);
 await fs.rename(other,backup);
 await fs.writeFile(path.join(backup,"release.json"),"corrupt");
 await assert.rejects(recover(),/readback_hold/);
 await fs.writeFile(path.join(backup,"release.json"),previous["release.json"]);
 const result=await recover();
 assert.equal(result.writes,3);
 for(const [name,bytes] of Object.entries(inputs))assert.deepEqual(await fs.readFile(path.join(target,name)),bytes);
 for(const [name,bytes] of Object.entries(previous))assert.deepEqual(await fs.readFile(path.join(backup,name)),bytes);
 assert.equal(readPublicationGuard(root).pending,false);
 await assert.rejects(recover(),/ticket_hold/);
});
