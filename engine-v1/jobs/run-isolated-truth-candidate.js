import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {buildExactProviderIsolationBoundary} from "../core/exact-provider-isolation-boundary.js";

const fail=reason=>{throw Error("isolated_truth_candidate:"+reason);};
const readJson=file=>JSON.parse(fs.readFileSync(file,"utf8"));
const git=(cwd,args)=>execFileSync("git",args,{cwd,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
function rows(root,day){
  const dir=path.join(root,"data","canonical-fixtures",day);
  const names=fs.readdirSync(dir).filter(n=>n.endsWith(".json")).sort();
  if(!names.length)fail("missing_canonical_day");
  return names.flatMap(name=>{
    const file=path.join(dir,name);
    if(!fs.lstatSync(file).isFile())fail("invalid_canonical_file");
    const payload=readJson(file);
    if(payload.dayKey!==day||payload.leagueSlug!==name.slice(0,-5)||!Array.isArray(payload.fixtures)||
      payload.fixtures.some(row=>row.leagueSlug!==payload.leagueSlug))fail("invalid_canonical_payload");
    return payload.fixtures;
  });
}

// Refresh reports intentionally contain a downstream hold. Accept exactly
// that hold, never a provider failure, partial runtime sync, or other error.
export function assertCompletedIsolatedTruth(result,day){
  if(result?.dayKey!==day||result.ok!==false||result.failedLeagueCount!==0||
    (result.flashscoreFinalRefresh?.attempted===true&&result.flashscoreFinalRefresh.ok!==true)||
    result.isolation?.ok!==true||result.isolation.status!=="PROTECTED_CANONICAL_ROWS_PRESERVED"||
    result.errors?.length!==1||result.errors[0]?.error!=="EXACT_PROVIDER_ISOLATION_DOWNSTREAM_HOLD"||
    result.canonicalRuntimeSync?.ok!==true||result.canonicalRuntimeSync.skipped!==false||
    !["RUNTIME_ISOLATION_BATCH_COMMITTED","RUNTIME_ISOLATION_BATCH_UNCHANGED"].includes(result.canonicalRuntimeSync.preflight?.status)||
    result.canonicalRuntimeSync.preflight?.authority?.runtimeWrite!==true||
    result.canonicalRuntimeSync.preflight?.authority?.publication!==false)
    fail("refresh_not_complete");
  return true;
}
export function assertCandidatePaths(paths,day){
  const prefix="data/canonical-fixtures/"+day+"/";
  for(const name of paths){
    if(name==="data/fixtures.json"||name==="data/fixtures.json.bak")continue;
    if(!name.startsWith(prefix)||!/^[A-Za-z0-9._~-]+\.json$/u.test(name.slice(prefix.length))||name.includes(".."))
      fail("unexpected_write:"+name);
  }
}
function main(){
  const [day,reportPath]=process.argv.slice(2);
  if(!/^\d{4}-\d{2}-\d{2}$/u.test(day||"")||!process.env.RUNNER_TEMP||
    path.resolve(reportPath||".")!==path.resolve(process.env.RUNNER_TEMP,"exact-provider-conflict-report.json"))
    fail("invalid_invocation");
  const source=git(process.cwd(),["rev-parse","--show-toplevel"]);
  const head=git(source,["rev-parse","HEAD"]);
  if(git(source,["status","--porcelain","--untracked-files=normal"]))fail("dirty_source");
  const reportBytes=fs.readFileSync(reportPath),report=JSON.parse(reportBytes);
  const boundary=buildExactProviderIsolationBoundary({dayKey:day,report,rows:rows(source,day)});
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),"aiml-truth-candidate-"));
  const candidate=path.join(temporary,"checkout");
  try{
    // A separate local clone, not a linked worktree: no shared mutable index
    // or Git refs. Dependency links are used only for module resolution.
    git(source,["clone","--quiet","--no-local","--no-hardlinks","--no-checkout",source,candidate]);
    git(candidate,["checkout","--quiet","--detach",head]);
    for(const dir of ["node_modules","engine-v1/node_modules"]){
      const target=path.join(source,dir);
      if(fs.existsSync(target))fs.symlinkSync(target,path.join(candidate,dir),"dir");
    }
    const script="import {runLiveStatusRefreshDay} from './engine-v1/jobs/run-live-status-refresh-day.js';"+
      "import fs from 'node:fs';const report=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));"+
      "const result=await runLiveStatusRefreshDay(process.argv[1],{exactProviderConflictReport:report,applyIsolatedRuntime:true,includeAllOpenStates:true,appendNewFixtures:false});"+
      "fs.writeFileSync(process.argv[3],JSON.stringify(result));";
    const resultPath=path.join(temporary,"result.json"),privateReport=path.join(temporary,"report.json");
    fs.writeFileSync(privateReport,reportBytes,{flag:"wx",mode:0o600});
    execFileSync(process.execPath,["--input-type=module","-e",script,day,privateReport,resultPath],
      {cwd:candidate,stdio:["ignore","inherit","inherit"],timeout:20*60*1000});
    const result=readJson(resultPath);
    assertCompletedIsolatedTruth(result,day);
    boundary.verifyCandidateRows(rows(candidate,day));
    const changes=git(candidate,["diff","--name-only","HEAD"]).split("\n").filter(Boolean);
    const untracked=git(candidate,["ls-files","--others","--exclude-standard"]).split("\n").filter(Boolean);
    assertCandidatePaths([...changes,...untracked],day);
    if(git(candidate,["diff","--diff-filter=D","--name-only","HEAD"]))fail("deletion_not_allowed");
    if(git(source,["rev-parse","HEAD"])!==head||git(source,["status","--porcelain","--untracked-files=normal"])||
      !fs.readFileSync(reportPath).equals(reportBytes))fail("source_drift");
    console.log(JSON.stringify({status:"ISOLATED_TRUTH_CANDIDATE_PASS",dayKey:day,sourceHead:head,
      changedPaths:changes,untrackedPaths:untracked,protectedCount:boundary.protectedCanonicalIds.length,
      canonicalRuntimeComplete:true,authority:{productionWrite:false,publication:false},candidateDiscarded:true}));
  }finally{fs.rmSync(temporary,{recursive:true,force:true});}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main();
