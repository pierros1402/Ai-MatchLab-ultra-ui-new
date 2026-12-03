import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {buildExactProviderIsolationBoundary} from "../core/exact-provider-isolation-boundary.js";
import {planDailyPublicationMembership,verifyDailyPublicationMembership,selectDailySettlementPreview} from "../core/daily-publication-membership-plan.js";

const fail=x=>{throw Error("daily_isolated_input:"+x);};
const sha=b=>createHash("sha256").update(b).digest("hex");
const git=(cwd,args,raw=false)=>execFileSync("git",args,{cwd,encoding:raw?null:"utf8",stdio:["ignore","pipe","pipe"],maxBuffer:128*1024*1024});
const str=(cwd,args)=>git(cwd,args).trim();
const nul=s=>s.split("\0").filter(Boolean);
const authority=()=>({productionWrite:false,publication:false,settlement:false});
function safeName(name){
  return typeof name==="string"&&/^[A-Za-z0-9._~/-]+$/u.test(name)&&name.split("/").every(p=>p&&p!=="."&&p!=="..");
}
export function admitAcquisitionPath(name,status){
  if(!safeName(name)||!["A","M","D"].includes(status))fail("invalid_path_or_status");
  const allowed=/^data\/(?:canonical-fixtures|coverage-reports|ingest-state|competition-admission|identity-recovery)\/.+\.json$/u.test(name)||
    name==="data/identity-decisions/production-identity-extension-ledger.v1.json";
  if(!allowed||status==="D"&&!name.startsWith("data/coverage-reports/"))fail("unexpected_acquisition_change:"+name);
}
function regular(root,name){
  if(!safeName(name))fail("invalid_path");
  const target=path.join(root,name), stat=fs.lstatSync(target);
  if(!stat.isFile()||stat.nlink!==1||fs.realpathSync(target)!==path.join(fs.realpathSync(root),name))fail("unsafe_file:"+name);
  return fs.readFileSync(target);
}
function inventory(root){
  if(str(root,["diff","--cached","--name-only"]))fail("staged_source");
  const entries=nul(git(root,["diff","--no-renames","--name-status","-z","HEAD"]));
  if(entries.length%2)fail("invalid_git_inventory");
  const changes=[];
  for(let i=0;i<entries.length;i+=2)changes.push([entries[i],entries[i+1]]);
  for(const name of nul(git(root,["ls-files","--others","--exclude-standard","-z"])))changes.push(["A",name]);
  const seen=new Set();
  return changes.map(([status,name])=>{
    admitAcquisitionPath(name,status);
    if(seen.has(name))fail("duplicate_path");
    seen.add(name);
    if(status==="D"){
      if(fs.existsSync(path.join(root,name)))fail("deleted_path_exists");
      return {path:name,status,bytes:null,sha256:null};
    }
    const b=regular(root,name);
    JSON.parse(b);
    return {path:name,status,bytes:b.length,sha256:sha(b)};
  }).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
}
function dayFiles(root,day){
  const prefix="data/canonical-fixtures/"+day+"/";
  const dir=path.join(root,prefix);
  if(!fs.lstatSync(dir).isDirectory()||fs.realpathSync(dir)!==path.join(fs.realpathSync(root),prefix.slice(0,-1)))fail("unsafe_canonical_day");
  const names=fs.readdirSync(dir).sort();
  if(!names.length)fail("empty_canonical_day");
  const rows=[],files=[];
  for(const n of names){
    if(!/^[A-Za-z0-9._~-]+\.json$/u.test(n))fail("invalid_canonical_name");
    const name=prefix+n,b=regular(root,name),p=JSON.parse(b);
    if(p.dayKey!==day||p.leagueSlug!==n.slice(0,-5)||!Array.isArray(p.fixtures)||p.fixtures.some(r=>r.leagueSlug!==p.leagueSlug))fail("invalid_canonical_payload");
    rows.push(...p.fixtures);files.push({path:name,bytes:b.length,sha256:sha(b)});
  }
  return {rows,files};
}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function createDailyInputCheckpoint({source,day,reportPath,checkout,outputDirectory}){
  if(!/^\d{4}-\d{2}-\d{2}$/u.test(day)||fs.existsSync(checkout)||fs.existsSync(outputDirectory))fail("invalid_invocation");
  source=fs.realpathSync(source);
  if(path.resolve(checkout).startsWith(source+path.sep)||path.resolve(outputDirectory).startsWith(source+path.sep))fail("output_inside_source");
  const head=str(source,["rev-parse","HEAD"]),reportBytes=fs.readFileSync(reportPath),report=JSON.parse(reportBytes);
  const changes=inventory(source),before=dayFiles(source,day);
  const boundary=buildExactProviderIsolationBoundary({dayKey:day,report,rows:before.rows});
  git(source,["clone","--quiet","--no-local","--no-hardlinks","--no-checkout",source,checkout]);
  git(checkout,["remote","remove","origin"]);
  git(checkout,["-c","core.autocrlf=false","checkout","--quiet","--detach",head]);
  for(const row of changes){
    const target=path.join(checkout,row.path);
    if(row.status==="D"){fs.unlinkSync(target);continue;}
    const bytes=regular(source,row.path);
    if(sha(bytes)!==row.sha256||bytes.length!==row.bytes)fail("source_bytes_drift");
    fs.mkdirSync(path.dirname(target),{recursive:true});
    if(fs.realpathSync(path.dirname(target))!==path.join(fs.realpathSync(checkout),path.dirname(row.path)))fail("unsafe_destination");
    if(fs.existsSync(target)&&!fs.lstatSync(target).isFile())fail("unsafe_destination");
    fs.writeFileSync(target,bytes);
  }
  const after=dayFiles(checkout,day);
  if(!same(before.files,after.files)||!same(changes,inventory(checkout)))fail("checkpoint_inventory_drift");
  boundary.verifyCandidateRows(after.rows);
  if(changes.length){
    git(checkout,["add","-A","--","data"]);
    for(const row of changes){
      if(row.status==="D")continue;
      const b=git(checkout,["show",":"+row.path],true);
      if(b.length!==row.bytes||sha(b)!==row.sha256)fail("staged_bytes_drift");
    }
  }
  git(checkout,["-c","user.name=AI MatchLab Diagnostic","-c","user.email=diagnostic@invalid","-c","core.hooksPath=/dev/null","commit","--allow-empty","--no-gpg-sign","-m","Private Daily acquisition checkpoint "+day]);
  const commit=str(checkout,["rev-parse","HEAD"]);
  if(str(checkout,["rev-parse","HEAD^"])!==head||str(checkout,["status","--porcelain"]))fail("checkpoint_commit_drift");
  const actual=nul(git(checkout,["diff","--no-renames","--name-status","-z",head,commit]));
  const expected=changes.flatMap(row=>[row.status,row.path]);
  if(!same(actual,expected))fail("checkpoint_write_set_drift");
  for(const row of changes){
    if(row.status==="D")continue;
    const entry=str(checkout,["ls-tree",commit,"--",row.path]);
    if(!/^100644 blob [a-f0-9]{40}\t/u.test(entry))fail("checkpoint_blob_mode");
    const b=git(checkout,["show",commit+":"+row.path],true);
    if(b.length!==row.bytes||sha(b)!==row.sha256)fail("committed_bytes_drift");
  }
  function verifySource(){
    if(str(source,["rev-parse","HEAD"])!==head||!same(inventory(source),changes)||!same(dayFiles(source,day).files,before.files)||!fs.readFileSync(reportPath).equals(reportBytes))fail("source_drift");
  }
  verifySource();
  fs.mkdirSync(outputDirectory,{mode:0o700});
  const bundle=path.join(outputDirectory,"daily-input.bundle");
  git(checkout,["branch","daily-isolated-input",commit]);
  git(checkout,["bundle","create",bundle,"refs/heads/daily-isolated-input","^"+head]);
  git(checkout,["bundle","verify",bundle]);
  if(str(checkout,["bundle","list-heads",bundle])!==commit+" refs/heads/daily-isolated-input")fail("bundle_ref");
  const receipt={schema:"ai-matchlab.daily-isolated-input.v1",dayKey:day,baseCommit:head,checkpointCommit:commit,
    checkpointTree:str(checkout,["rev-parse","HEAD^{tree}"]),reportSha256:sha(reportBytes),bundleSha256:sha(fs.readFileSync(bundle)),
    changes,canonicalFiles:before.files,protectedCanonicalIds:boundary.protectedCanonicalIds,authority:authority()};
  fs.writeFileSync(path.join(outputDirectory,"checkpoint.json"),JSON.stringify(receipt,null,2)+"\n",{flag:"wx",mode:0o600});
  verifySource();
  return {receipt,verifySource};
}

function main(){
  const [day,reportPath]=process.argv.slice(2),root=process.env.RUNNER_TEMP;
  if(!root||path.resolve(reportPath||".")!==path.resolve(root,"exact-provider-conflict-report.json"))fail("invalid_cli_invocation");
  const source=str(process.cwd(),["rev-parse","--show-toplevel"]);
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),"aiml-daily-input-"));
  const checkout=path.join(temporary,"checkout");
  try{
    const {receipt,verifySource}=createDailyInputCheckpoint({source,day,reportPath,checkout,outputDirectory:path.join(root,"daily-isolated-input")});
    console.log(JSON.stringify({status:"DAILY_ISOLATED_INPUT_CHECKPOINT_VERIFIED",...receipt}));
    for(const dir of ["node_modules","engine-v1/node_modules"]){
      const target=path.join(source,dir);
      if(fs.existsSync(target))fs.symlinkSync(target,path.join(checkout,dir),"dir");
    }
    // Bind the previous snapshot to the acquisition checkpoint, not a
    // mutable latest pointer. Missing/invalid baseline stays held.
    const prefix="data/deploy-snapshots/"+day+"/";
    const baselinePath=path.join(checkout,prefix);
    const output=path.join(root,"daily-isolated-input","publication-membership.json");
    let executeSettlementPreview=false, verifyMembership=()=>{};
    if(!fs.existsSync(path.join(baselinePath,"manifest.json"))){
      fs.writeFileSync(output,JSON.stringify({status:"PUBLICATION_MEMBERSHIP_HOLD",dayKey:day,reason:"MISSING_PUBLISHED_BASELINE",checkpointCommit:receipt.checkpointCommit,authority:authority()},null,2)+"\n",{flag:"wx",mode:0o600});
    }else{
      const readBaseline=()=>{
        const manifestBytes=regular(checkout,prefix+"manifest.json"),m=JSON.parse(manifestBytes);
        const names=["manifest.json",...Object.keys(m.fileHashes??{}),...(m.details??[]).map(d=>"details/"+d.file)];
        const baseline=new Map();
        for(const name of names){
          if(!/^(?:details\/)?[A-Za-z0-9._~-]+\.json$/u.test(name)||name.includes("..")||baseline.has(name))fail("invalid_baseline_inventory");
          const b=regular(checkout,prefix+name);
          if(!git(checkout,["show",receipt.checkpointCommit+":"+prefix+name],true).equals(b))fail("baseline_git_bytes_drift");
          baseline.set(name,b);
        }
        return baseline;
      };
      const input=()=>({day,canonicalRows:dayFiles(checkout,day).rows,report:JSON.parse(fs.readFileSync(reportPath)),baseline:readBaseline()});
      const plan=planDailyPublicationMembership(input());
      fs.writeFileSync(output,JSON.stringify({checkpointCommit:receipt.checkpointCommit,plan},null,2)+"\n",{flag:"wx",mode:0o600});
      const persisted=fs.readFileSync(output);
      verifyMembership=()=>{
        if(!fs.readFileSync(output).equals(persisted))fail("membership_receipt_drift");
        const saved=JSON.parse(persisted);
        if(saved.checkpointCommit!==receipt.checkpointCommit)fail("membership_checkpoint_drift");
        verifyDailyPublicationMembership({plan:saved.plan,...input()});
        return selectDailySettlementPreview({plan:saved.plan,...input()});
      };
      executeSettlementPreview=verifyMembership();
      verifySource();
      console.log(JSON.stringify({status:plan.status,checkpointCommit:receipt.checkpointCommit,blockers:plan.blockers,authority:plan.authority}));
    }
    // Even exact parity permits only disposable settlement/publication.
    // Population differences or a missing baseline retain the truth-only lane.
    const env={...process.env,AIML_ISOLATED_SETTLEMENT_PREVIEW:"0"};
    execFileSync(process.execPath,["engine-v1/jobs/run-isolated-truth-candidate.js",day,reportPath],{cwd:checkout,env,stdio:"inherit",timeout:20*60*1000});
    verifySource();
    if(executeSettlementPreview&&verifyMembership()!==true)fail("membership_admission_drift");
    execFileSync(process.execPath,["engine-v1/jobs/verify-isolated-truth-candidate.js",day,reportPath],{cwd:checkout,env:{...env,AIML_ISOLATED_SETTLEMENT_PREVIEW:executeSettlementPreview?"1":"0"},stdio:"inherit",timeout:45*60*1000});
    verifySource();
    if(executeSettlementPreview&&verifyMembership()!==true)fail("membership_readback_drift");
    const verification=JSON.parse(fs.readFileSync(path.join(root,"isolated-truth-verification.json")));
    if(verification.baseCommit!==receipt.checkpointCommit||verification.dayKey!==day||verification.ok!==true||
       Object.values(authority()).some(x=>x!==false)||verification.authority?.productionWrite!==false||
       verification.authority?.publication!==false||verification.authority?.settlement!==false)fail("truth_receipt_binding");
    if(executeSettlementPreview&&(verification.unifiedReadback?.status!=="ISOLATED_UNIFIED_SOURCE_REPLAY_VERIFIED"||
       verification.unifiedReadback?.manifestSha256!==verification.unified?.manifestSha256))fail("unified_preview_not_verified");
    if(!executeSettlementPreview&&(verification.settlement!==null||verification.publicationPreview!==null))fail("unexpected_downstream_preview");
    console.log(JSON.stringify({status:executeSettlementPreview?"DAILY_ISOLATED_UNIFIED_PREVIEW_VERIFIED":"DAILY_ISOLATED_TRUTH_VERIFIED_PUBLICATION_HOLD",checkpointCommit:receipt.checkpointCommit,authority:authority()}));
  }finally{fs.rmSync(temporary,{recursive:true,force:true});}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main();
