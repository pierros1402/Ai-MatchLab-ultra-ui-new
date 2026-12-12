import crypto from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promoteDirectory, resolveImmutableGithubRef } from "./sync-deploy-snapshot-from-github.js";
import { resolveDataPath } from "../storage/data-root.js";
import { beginPublication, finishPublication, waitForPublicationReadersToDrain, recordAuxiliaryPublicationAdmission, inspectInterruptedPublication, claimInterruptedPlanC } from "../system-health/runtime-publication-guard.js";
import { comparisonPublicationOrder } from "./runtime-settlement-generation.js";
import { validatePlanCShadowDay } from "../value/plan-c-shadow-export.js";

const DEFAULT_REPO = process.env.SNAPSHOT_SYNC_REPO || "pierros1402/Ai-MatchLab-ultra-ui-new";
const DEFAULT_REF = process.env.SNAPSHOT_SYNC_BRANCH || "main";
const FETCH_TIMEOUT_MS = Number(process.env.SNAPSHOT_SYNC_FETCH_TIMEOUT_MS || 30000);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/u;

function clean(value) {
  return String(value ?? "").trim();
}

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function parseJsonBuffer(buffer, label) {
  try {
    return JSON.parse(Buffer.from(buffer).toString("utf8"));
  } catch (error) {
    throw new Error(`${label}_json_invalid:${clean(error?.message || error)}`);
  }
}

function rawUrl(repo, ref, repoPath) {
  const safePath = repoPath.split("/").map(encodeURIComponent).join("/");
  return `https://raw.githubusercontent.com/${repo}/${ref}/${safePath}`;
}

async function fetchRequired(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { "user-agent": "aimatchlab-plan-c-shadow-sync/1" }
    });
    if (!response.ok) throw new Error(`plan_c_shadow_download_failed:${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

export function validatePlanCShadowSyncPair({ dayKey, payloadBuffer, auditBuffer }) {
  const day = clean(dayKey);
  if (!DAY_RE.test(day)) throw new Error("plan_c_shadow_sync_day_invalid");
  const payload = parseJsonBuffer(payloadBuffer, "plan_c_shadow_payload");
  const validation = validatePlanCShadowDay(payload, day);
  if (!validation.ok) {
    throw new Error(`plan_c_shadow_sync_payload_invalid:${validation.errors.join(",")}`);
  }
  const audit = parseJsonBuffer(auditBuffer, "plan_c_shadow_audit");
  const payloadSha256 = sha256(payloadBuffer);
  if (
    audit?.schema !== "ai-matchlab.plan-c-shadow-build-audit.v1" ||
    audit?.ok !== true ||
    audit?.date !== day ||
    audit?.productionEligible !== false ||
    audit?.outputSha256 !== payloadSha256 ||
    audit?.count !== validation.count ||
    audit?.pickCount !== validation.pickCount
  ) {
    throw new Error("plan_c_shadow_sync_audit_binding_invalid");
  }
  return {
    payload,
    audit,
    payloadSha256,
    auditSha256: sha256(auditBuffer),
    count: validation.count,
    pickCount: validation.pickCount
  };
}

// Verify current payload/audit/release before comparing the source revision.
export async function inspectPlanCShadowPublication(targetDir,day,repo,ref,verified,payloadBuffer,auditBuffer){
  try{await fsp.lstat(targetDir);}catch(e){if(e.code==='ENOENT')return 'admitted';throw e;}
  const st=await fsp.lstat(targetDir);
  if(!st.isDirectory())return 'unverified';
  const names=(await fsp.readdir(targetDir)).sort();
  if(JSON.stringify(names)!==JSON.stringify(['plan-c-shadow-audit.json','plan-c-shadow.json','release.json']))return 'unverified';
  const read=async name=>{
    const file=path.join(targetDir,name),st=await fsp.lstat(file);
    if(!st.isFile()||st.nlink!==1)throw Error('plan_c_shadow_nonregular');
    return fsp.readFile(file);
  };
  try{
    const previous=await read('plan-c-shadow.json'),audit=await read('plan-c-shadow-audit.json');
    const old=validatePlanCShadowSyncPair({dayKey:day,payloadBuffer:previous,auditBuffer:audit});
    const receipt=JSON.parse(await read('release.json'));
    if(receipt.schema!=='ai-matchlab.plan-c-shadow-runtime-release.v1'||receipt.ok!==true||
       receipt.date!==day||receipt.mode!=='SHADOW'||receipt.productionEligible!==false||
       receipt.repo!==repo||!/^[a-f0-9]{40}$/.test(receipt.ref||'')||
       receipt.payloadSha256!==old.payloadSha256||receipt.auditSha256!==old.auditSha256||
       receipt.count!==old.count||receipt.pickCount!==old.pickCount)return 'unverified';
    if(receipt.ref===ref&&previous.equals(payloadBuffer)&&audit.equals(auditBuffer))return 'replayed';
    const order=comparisonPublicationOrder(previous,payloadBuffer,day);
    // Identical predictions but different audit/ref still require an exact
    // release receipt update, not a duplicate prediction generation.
    return order==='advance'||order==='identical'?'admitted':order;
  }catch{return 'unverified';}
}

// Admit only exact prior or intended files. Directory absence is safe
// only when the entire original three-file inventory was absent. For an
// interrupted directory rename with a prior release, require its exact
// preserved backup (not an arbitrary same-day backup).
const shadowNames=["plan-c-shadow-audit.json","plan-c-shadow.json","release.json"];
async function readShadowTree(dir){
  let st;try{st=await fsp.lstat(dir);}catch(e){if(e.code==="ENOENT")return null;throw e;}
  if(!st.isDirectory())throw Error("plan_c_recovery_nonregular");
  const names=(await fsp.readdir(dir)).sort();
  if(names.some(name=>!shadowNames.includes(name)))throw Error("plan_c_recovery_inventory");
  const files={};
  for(const name of names){
    const file=path.join(dir,name),stat=await fsp.lstat(file);
    if(!stat.isFile()||stat.nlink!==1)throw Error("plan_c_recovery_nonregular");
    files[name]=await fsp.readFile(file);
  }
  return files;
}
export async function inspectInterruptedPlanCState({dataRoot,day,inputs,receipt}){
  const prefix="runtime-releases/plan-c-shadow/";
  const base=path.join(dataRoot,"runtime-releases","plan-c-shadow");
  for(const dir of [path.join(dataRoot,"runtime-releases"),base]){
    const st=await fsp.lstat(dir);
    if(!st.isDirectory())return null;
  }
  const target=await readShadowTree(path.join(base,day));
  const rows=new Map(receipt.prior.map(x=>[x.name,x]));
  const oldMatches=(name,bytes)=>{
    const row=rows.get(prefix+day+"/"+name);
    return row?.present===false?bytes==null:
      row?.present===true&&bytes!=null&&bytes.length===row.bytes&&sha256(bytes)===row.sha256;
  };
  const oldAbsent=shadowNames.every(name=>oldMatches(name,null));
  const allIntended=target!==null&&shadowNames.every(name=>target[name]?.equals(inputs[name]));
  if(allIntended)return {admitted:true,writes:[]};
  // Existing or partially copied directory: every present byte must be
  // admitted old/new; any missing original member needs preserved backup.
  let needsBackup=false;
  for(const name of shadowNames){
    const bytes=target?.[name]??null;
    if(bytes?.equals(inputs[name])||oldMatches(name,bytes))continue;
    if(bytes===null){needsBackup=true;continue;}
    return null;
  }
  if(needsBackup&&!oldAbsent){
    const expected=".backup-"+day+"-"+receipt.token;
    if(receipt.backupName!==expected||!/^[a-f0-9-]{36}$/.test(receipt.token||""))return null;
    const backup=await readShadowTree(path.join(base,expected));
    if(!backup||!shadowNames.every(name=>oldMatches(name,backup[name]??null)))return null;
  }
  return {admitted:true,writes:shadowNames.filter(name=>!target?.[name]?.equals(inputs[name]))};
}
export async function resumeInterruptedPlanC({dataRoot,repo,ref,day,inputs,expected}){
  const proof=inspectInterruptedPublication(dataRoot);
  if(!expected||proof.state!=="GONE"||proof.mode!=="plan-c-shadow"||proof.day!==day||proof.ref!==ref||
    proof.token!==expected.token||proof.ownerToken!==expected.ownerToken)throw Error("plan_c_recovery_ticket_hold");
  const input={repo,ref,day,mode:"plan-c-shadow",inputs,priorFiles:shadowNames.map(name=>"runtime-releases/plan-c-shadow/"+day+"/"+name)};
  const inspect=receipt=>inspectInterruptedPlanCState({dataRoot,day,inputs,receipt});
  const {ticket,receipt,plan}=await claimInterruptedPlanC(dataRoot,proof,input,inspect);
  await waitForPublicationReadersToDrain(dataRoot);
  if(JSON.stringify(await inspect(receipt))!==JSON.stringify(plan))throw Error("plan_c_recovery_plan_changed");
  const target=path.join(dataRoot,"runtime-releases","plan-c-shadow",day);
  await fsp.mkdir(target,{recursive:true});
  for(const name of plan.writes){
    const file=path.join(target,name),temp=path.join(path.dirname(target),".recovery-"+crypto.randomUUID()+".tmp");
    try{
      const h=await fsp.open(temp,"wx",0o600);
      try{await h.writeFile(inputs[name]);await h.sync();}finally{await h.close();}
      await fsp.rename(temp,file);
      if(process.platform!=="win32"){const d=await fsp.open(target,"r");try{await d.sync();}finally{await d.close();}}
    }finally{await fsp.rm(temp,{force:true});}
  }
  const final=await inspect(receipt);
  if(!final?.admitted||final.writes.length!==0)throw Error("plan_c_recovery_completion_hold");
  await finishPublication(dataRoot,ticket);
  return {recovered:true,replayed:plan.writes.length===0,writes:plan.writes.length};
}

export async function syncPlanCShadowFromGithub(dayKey, options = {}) {
  const day = clean(dayKey);
  if (!DAY_RE.test(day)) throw new Error("plan_c_shadow_sync_day_invalid");
  const repo = clean(options.repo || DEFAULT_REPO);
  const ref = await resolveImmutableGithubRef(options.ref || DEFAULT_REF, repo);
  const basePath = "data/plan-c-shadow";
  const payloadBuffer = await fetchRequired(rawUrl(repo, ref, `${basePath}/${day}.json`));
  const auditBuffer = await fetchRequired(rawUrl(repo, ref, `${basePath}/_audit/${day}.json`));
  const verified = validatePlanCShadowSyncPair({ dayKey: day, payloadBuffer, auditBuffer });

  const runtimeBase = options.runtimeRoot || resolveDataPath("runtime-releases", "plan-c-shadow");
  const release = {
    schema: "ai-matchlab.plan-c-shadow-runtime-release.v1",
    ok: true,
    mode: "SHADOW",
    productionEligible: false,
    date: day,
    repo,
    ref,
    payloadSha256: verified.payloadSha256,
    auditSha256: verified.auditSha256,
    count: verified.count,
    pickCount: verified.pickCount
  };

  if(options.recoveryTicket!=null){
    if(options.runtimeRoot||repo!==DEFAULT_REPO||options.ref!==ref)throw Error("plan_c_recovery_source_hold");
    const result=await resumeInterruptedPlanC({dataRoot:resolveDataPath(),repo,ref,day,expected:options.recoveryTicket,
      inputs:{"plan-c-shadow.json":payloadBuffer,"plan-c-shadow-audit.json":auditBuffer,"release.json":Buffer.from(JSON.stringify(release,null,2)+"\n")}});
    return {ok:true,dayKey:day,repo,ref,payloadSha256:verified.payloadSha256,auditSha256:verified.auditSha256,count:verified.count,pickCount:verified.pickCount,productionEligible:false,...result};
  }
  await fsp.mkdir(runtimeBase,{recursive:true});
  const stageDir=await fsp.mkdtemp(path.join(runtimeBase,`.stage-${day}-`));
  const targetDir=path.join(runtimeBase,day);
  let backupDir=null;
  let publicationComplete = false;
  let replayed=false;
  try {
    await fsp.writeFile(path.join(stageDir, "plan-c-shadow.json"), payloadBuffer);
    await fsp.writeFile(path.join(stageDir, "plan-c-shadow-audit.json"), auditBuffer);
    await fsp.writeFile(path.join(stageDir, "release.json"), `${JSON.stringify(release, null, 2)}\n`, "utf8");
    // Plan C shadow uses the same physical dataRoot as the snapshot/Value writers.
    // The exclusive guard serializes those writers and drains prior HTTP leases
    // before any shadow directory mutation. A failure retains HOLD evidence.
    const publication = await beginPublication(resolveDataPath(), {
      day, ref, mode: "plan-c-shadow"
    });
    backupDir=path.join(runtimeBase,".backup-"+day+"-"+publication.token);
    await waitForPublicationReadersToDrain(resolveDataPath());
    const order=await inspectPlanCShadowPublication(targetDir,day,repo,ref,verified,payloadBuffer,auditBuffer);
    if(order!=='admitted'&&order!=='replayed'){
      if(order==='regression'||order==='conflict')await finishPublication(resolveDataPath(),publication);
      throw Error('plan_c_shadow_publication_order_'+order);
    }
    replayed=order==='replayed';
    if(!replayed){
      // Record the exact source pair and prior served state before promotion.
      // Custom isolated runtime roots remain outside the production receipt path.
      if(!options.runtimeRoot)await recordAuxiliaryPublicationAdmission(resolveDataPath(),publication,{repo,ref,day,mode:"plan-c-shadow",
        inputs:{"plan-c-shadow.json":payloadBuffer,"plan-c-shadow-audit.json":auditBuffer,
          "release.json":Buffer.from(JSON.stringify(release,null,2)+"\n")},
        priorFiles:["plan-c-shadow.json","plan-c-shadow-audit.json","release.json"].map(name=>"runtime-releases/plan-c-shadow/"+day+"/"+name),backupName:path.basename(backupDir)});
      await promoteDirectory(stageDir, targetDir, backupDir, { retainBackup: true });
    }
    await finishPublication(resolveDataPath(), publication);
    publicationComplete = true;
  } finally {
    await fsp.rm(stageDir, { recursive: true, force: true }).catch(() => {});
    // Keep possible rollback evidence after any failed promotion or completion.
    if (publicationComplete) {
      if (!backupDir) throw Error('plan_c_completed_backup_locator_missing');
      await fsp.rm(backupDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  return {
    ok: true,
    dayKey: day,
    repo,
    ref,
    payloadSha256: verified.payloadSha256,
    auditSha256: verified.auditSha256,
    count: verified.count,
    pickCount: verified.pickCount,
    replayed,
    productionEligible: false
  };
}

function parseCliArgs(argv) {
  const out = { day: "", ref: "", recoverToken:null, recoverOwner:null };
  for (const token of argv) {
    if (token.startsWith("--day=")) out.day = token.slice(6);
    else if (token.startsWith("--ref=")) out.ref = token.slice(6);
    else if(token.startsWith("--recover-token="))out.recoverToken=token.slice(16);
    else if(token.startsWith("--recover-owner="))out.recoverOwner=token.slice(16);
    else if (!token.startsWith("--") && !out.day) out.day = token;
    else throw new Error(`unknown_argument:${token}`);
  }
  return out;
}

const entryUrl = process.argv[1] ? pathToFileURL(process.argv[1]).href : null;
if (entryUrl === import.meta.url) {
  const args = parseCliArgs(process.argv.slice(2));
  const recoveryTicket=args.recoverToken!==null||args.recoverOwner!==null?{token:args.recoverToken,ownerToken:args.recoverOwner}:null;
  syncPlanCShadowFromGithub(args.day, { ref: args.ref || DEFAULT_REF,recoveryTicket })
    .then(result => process.stdout.write(`${JSON.stringify(result)}\n`))
    .catch(error => {
      process.stderr.write(`[plan-c-shadow-sync] fatal ${String(error?.stack || error)}\n`);
      process.stdout.write(`${JSON.stringify({ ok: false, error: clean(error?.message || error) })}\n`);
      process.exitCode = 1;
    });
}
