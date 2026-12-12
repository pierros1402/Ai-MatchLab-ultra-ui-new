import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {createHash} from "node:crypto";
import {isDeepStrictEqual as equal} from "node:util";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {buildExactProviderIsolationBoundary} from "../core/exact-provider-isolation-boundary.js";
import {verifyIsolatedRuntimeSemantics} from "../core/isolated-runtime-semantic-verifier.js";
import {assertIsolatedSettlementResult,verifyNewFinalInventory,verifyIsolatedFinalProvenance} from "../core/isolated-settlement-candidate.js";
import {replaySettlementFeed,verifySettlementFeedSource} from "../core/isolated-settlement-feed-evidence.js";
import {persistIsolatedSettlementEvidence} from "../core/isolated-settlement-persistence.js";
import {persistUnifiedIsolatedCandidate,verifyUnifiedIsolatedCandidate} from "../core/isolated-unified-candidate.js";
import {assertCandidatePaths} from "./run-isolated-truth-candidate.js";

const fail=reason=>{throw Error("isolated_truth_verifier:"+reason);};
const sha=b=>createHash("sha256").update(b).digest("hex");
const git=(cwd,args,raw=false)=>execFileSync("git",args,{cwd,encoding:raw?null:"utf8",stdio:["ignore","pipe","pipe"],maxBuffer:128*1024*1024});
const str=(cwd,args)=>git(cwd,args).trim();
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/u.test(x);
const oid=x=>typeof x==="string"&&/^[a-f0-9]{40}$/u.test(x);
const read=file=>{
  if(!fs.lstatSync(file).isFile())fail("not_regular_file");
  return fs.readFileSync(file);
};
function canonicalRows(repo,commit,day){
  const prefix="data/canonical-fixtures/"+day+"/";
  const names=str(repo,["ls-tree","-r","--name-only",commit,"--",prefix]).split("\n").filter(Boolean);
  if(!names.length)fail("missing_canonical_day");
  return names.flatMap(name=>{
    if(!name.startsWith(prefix)||!/^[A-Za-z0-9._~-]+\.json$/u.test(name.slice(prefix.length))||name.includes(".."))fail("invalid_canonical_path");
    const entry=str(repo,["ls-tree",commit,"--",name]);
    if(!/^100644 blob [a-f0-9]{40}\t/u.test(entry))fail("invalid_canonical_mode");
    const doc=JSON.parse(git(repo,["show",commit+":"+name],true));
    if(doc.dayKey!==day||doc.leagueSlug!==name.slice(prefix.length,-5)||!Array.isArray(doc.fixtures)||
       doc.fixtures.some(row=>row.leagueSlug!==doc.leagueSlug))fail("invalid_canonical_document");
    return doc.fixtures;
  });
}

// Independent receiver: only a disposable repository may import the bundle.
// The source ref and working tree are never moved. A successful verification
// grants no publication, settlement or production mutation authority.
export function verifyIsolatedTruthCandidate({source,day,reportPath,inputDirectory,
 executeSettlementPreview=process.env.AIML_ISOLATED_SETTLEMENT_PREVIEW==="1",unifiedPackage=null}){
  if(typeof executeSettlementPreview!=="boolean"||unifiedPackage&&executeSettlementPreview)fail("invalid_verification_mode");
  if(typeof day!=="string"||!/^\d{4}-\d{2}-\d{2}$/u.test(day))fail("invalid_day");
  const sourceHead=str(source,["rev-parse","HEAD"]);
  if(str(source,["status","--porcelain","--untracked-files=normal"]))fail("dirty_source");
  if(!fs.lstatSync(inputDirectory).isDirectory())fail("invalid_input_directory");
  const manifestBytes=read(path.join(inputDirectory,"candidate-manifest.json"));
  const m=JSON.parse(manifestBytes);
  const reportBytes=read(reportPath);
  if(m.schema!=="ai-matchlab.isolated-truth-candidate.v1"||m.dayKey!==day||m.baseCommit!==sourceHead||
    !oid(m.baseCommit)||!oid(m.candidateCommit)||!oid(m.candidateTree)||m.reportSha256!==sha(reportBytes)||
    m.authority?.productionWrite!==false||m.authority?.publication!==false||m.authority?.settlement!==false||
    !Array.isArray(m.files))fail("manifest_binding");
  const names=m.files.map(row=>row.path);
  assertCandidatePaths(names,day);
  if(new Set(names).size!==names.length||JSON.stringify([...names].sort())!==JSON.stringify(names)||
    m.files.some(row=>!hex(row.sha256)||!Number.isSafeInteger(row.bytes)||row.bytes<0))fail("invalid_inventory");
  const expectedFiles=names.length?["candidate-manifest.json","truth-candidate.bundle"]:["candidate-manifest.json"];
  if(JSON.stringify(fs.readdirSync(inputDirectory).sort())!==JSON.stringify(expectedFiles))fail("unexpected_artifact_inventory");
  const boundary=buildExactProviderIsolationBoundary({dayKey:day,report:JSON.parse(reportBytes),
    rows:canonicalRows(source,sourceHead,day)});
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),"aiml-truth-verify-"));
  const receiver=path.join(temporary,"receiver");
  try{
    git(source,["clone","--quiet","--no-local","--no-hardlinks","--no-checkout",source,receiver]);
    git(receiver,["checkout","--quiet","--detach",sourceHead]);
    if(names.length){
      if(!hex(m.bundleSha256)||m.candidateCommit===sourceHead)fail("invalid_bundle_contract");
      const bundle=path.join(temporary,"candidate.bundle");
      const bundleBytes=read(path.join(inputDirectory,"truth-candidate.bundle"));
      if(sha(bundleBytes)!==m.bundleSha256)fail("bundle_digest");
      fs.writeFileSync(bundle,bundleBytes,{flag:"wx",mode:0o600});
      git(receiver,["bundle","verify",bundle]);
      if(str(receiver,["bundle","list-heads",bundle])!==m.candidateCommit+" refs/heads/isolated-truth-candidate")fail("bundle_ref");
      git(receiver,["-c","fetch.fsckObjects=true","fetch","--no-tags","--no-write-fetch-head",bundle,
        "refs/heads/isolated-truth-candidate:refs/heads/verified-isolated-truth-candidate"]);
      if(str(receiver,["rev-list","--parents","-n","1",m.candidateCommit])!==m.candidateCommit+" "+sourceHead)fail("candidate_parent");
      const changes=str(receiver,["diff","--no-renames","--name-status",sourceHead,m.candidateCommit]).split("\n").filter(Boolean);
      const actual=changes.map(line=>{
        const parts=line.split("\t");
        if(parts.length!==2||!["A","M"].includes(parts[0]))fail("invalid_change_type");
        return parts[1];
      }).sort();
      if(JSON.stringify(actual)!==JSON.stringify(names))fail("commit_inventory");
      for(const row of m.files){
        const entry=str(receiver,["ls-tree",m.candidateCommit,"--",row.path]);
        if(!/^100644 blob [a-f0-9]{40}\t/u.test(entry))fail("invalid_blob_mode");
        const bytes=git(receiver,["show",m.candidateCommit+":"+row.path],true);
        if(bytes.length!==row.bytes||sha(bytes)!==row.sha256)fail("committed_bytes");
      }
    }else if(m.candidateCommit!==sourceHead||m.bundleSha256!==null)fail("invalid_noop_contract");
    if(str(receiver,["rev-parse",m.candidateCommit+"^{tree}"])!==m.candidateTree)fail("candidate_tree");
    const candidateRows=canonicalRows(receiver,m.candidateCommit,day);
    boundary.verifyCandidateRows(candidateRows);
    const runtimeBefore=JSON.parse(git(receiver,["show",sourceHead+":data/fixtures.json"],true));
    const runtime=JSON.parse(git(receiver,["show",m.candidateCommit+":data/fixtures.json"],true));
    const runtimeSemantics=verifyIsolatedRuntimeSemantics({before:runtimeBefore,after:runtime,
      canonicalRows:candidateRows,protectedCanonicalIds:boundary.protectedCanonicalIds,day});
    let independentUnifiedSemantics=null;
    if(unifiedPackage){
      const directory=unifiedPackage.directory;
      if(path.resolve(inputDirectory)!==path.resolve(directory,"truth")||
        path.resolve(reportPath)!==path.resolve(directory,"conflict-report.json"))fail("unified_input_binding");
      const check=()=>verifyUnifiedIsolatedCandidate({day,directory,expectedManifestSha256:unifiedPackage.expectedManifestSha256});
      const verifiedPackage=check();
      const receipt=JSON.parse(read(path.join(directory,"verification.json")));
      if(receipt.baseCommit!==sourceHead||receipt.candidateCommit!==m.candidateCommit||
        receipt.candidateTree!==m.candidateTree||receipt.manifestSha256!==sha(manifestBytes)||
        !equal(receipt.runtimeSemantics,runtimeSemantics))fail("unified_truth_receipt_mismatch");
      const sm=JSON.parse(read(path.join(directory,"settlement","settlement-manifest.json")));
      if(!equal(sm.protectedCanonicalIds,[...boundary.protectedCanonicalIds].sort()))fail("unified_protected_partition");
      const canonical=new Map(candidateRows.map(row=>[row.canonicalId,row]));
      const observations=replaySettlementFeed(JSON.parse(read(path.join(directory,"settlement","feed-evidence.json"))),day);
      for(const row of sm.admitted){
        const payload=JSON.parse(read(path.join(directory,"settlement","finals",row.canonicalId+".json")));
        const fixture=canonical.get(row.canonicalId);
        if(!fixture)fail("unified_final_canonical_missing");
        verifyIsolatedFinalProvenance(payload,fixture,day);
        const proof=verifySettlementFeedSource(payload,observations,day);
        if(!proof.verified||proof.observationCount!==row.rawObservationCount)fail("unified_final_replay");
        if(str(receiver,["ls-tree",sourceHead,"--",row.path]))fail("unified_existing_final_overwrite");
      }
      const publication=path.join(directory,"publication"),prefix="data/deploy-snapshots/"+day+"/";
      const published=JSON.parse(read(path.join(publication,"fixtures.json")));
      const prior=JSON.parse(git(receiver,["show",sourceHead+":"+prefix+"fixtures.json"],true));
      const priorRows=new Map(prior.fixtures.map(row=>[row.canonicalId,row]));
      const held=new Set(boundary.protectedCanonicalIds);
      const current=new Set(published.fixtures.map(row=>row.canonicalId));
      if(current.size!==canonical.size||[...canonical.keys()].some(id=>!current.has(id)))fail("unified_publication_membership");
      for(const row of published.fixtures){
        const id=row.canonicalId;
        if(held.has(id)){
          if(!equal(row,priorRows.get(id))||
            !read(path.join(publication,"details",id+".json")).equals(git(receiver,["show",sourceHead+":"+prefix+"details/"+id+".json"],true)))
            fail("unified_held_publication_changed");
        }else{
          const expected=canonical.get(id);
          for(const field of ["status","scoreHome","scoreAway","leagueSlug","dayKey","kickoffUtc"])
            if(!equal(row[field],expected[field]))fail("unified_publication_truth_mismatch:"+id+":"+field);
        }
      }
      for(const name of ["value.json","value-audit.json","plan-c-shadow.json","plan-c-shadow-audit.json"]){
        const exists=Boolean(str(receiver,["ls-tree",sourceHead,"--",prefix+name]));
        const target=path.join(publication,name);
        if(exists!==fs.existsSync(target)||exists&&!read(target).equals(git(receiver,["show",sourceHead+":"+prefix+name],true)))
          fail("unified_frozen_artifact_changed:"+name);
      }
      if(!equal(check(),verifiedPackage))fail("unified_package_drift");
      independentUnifiedSemantics=Object.freeze({ok:true,status:"ISOLATED_UNIFIED_SOURCE_REPLAY_VERIFIED",
        manifestSha256:verifiedPackage.manifestSha256,canonicalCount:canonical.size,
        protectedCount:held.size,admittedFinalCount:sm.admitted.length,authority:{productionWrite:false,publication:false,settlement:false}});
    }
    let settlement=null,publicationPreview=null;
    if(executeSettlementPreview){
      // Run only after semantic admission, on the exact imported commit.
      git(receiver,["checkout","--quiet","--detach",m.candidateCommit]);
      for(const dir of ["node_modules","engine-v1/node_modules"]){
        const target=path.join(source,dir);
        if(fs.existsSync(target))fs.symlinkSync(target,path.join(receiver,dir),"dir");
      }
      const prefix="data/final-results/"+day+"/";
      const inventory=()=>{
        const dir=path.join(receiver,prefix),out=new Map();
        if(!fs.existsSync(dir))return out;
        for(const name of fs.readdirSync(dir).sort()){
          const file=path.join(dir,name);
          if(!fs.lstatSync(file).isFile())fail("invalid_final_inventory");
          out.set(prefix+name,fs.readFileSync(file));
        }
        return out;
      };
      const before=inventory(),privateReport=path.join(temporary,"settlement-report.json"),resultPath=path.join(temporary,"settlement-result.json");
      fs.writeFileSync(privateReport,reportBytes,{flag:"wx",mode:0o600});
      const feedEvidencePath=path.join(temporary,"feed-evidence.json");
      const script="import {captureSettlementFeed} from './engine-v1/core/isolated-settlement-feed-evidence.js';"+
        "import {exportVerifiedFinalResultsDay} from './engine-v1/jobs/export-verified-final-results-day.js';"+
        "import fs from 'node:fs';const report=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));"+
        "const result=await exportVerifiedFinalResultsDay(process.argv[1],{allFixtures:true,write:true,exactProviderConflictReport:report,applyIsolatedSettlement:true,"+
        "dependencies:{fetchFlashscoreFixtures:async options=>{const captured=await captureSettlementFeed({...options,day:process.argv[1]});fs.writeFileSync(process.argv[4],JSON.stringify(captured.evidence),{flag:'wx'});return captured.feed;},checkpointHistoryIfRequired:()=>({enabled:false,reason:'isolated_candidate_no_archive'})}});"+
        "fs.writeFileSync(process.argv[3],JSON.stringify(result));";
      execFileSync(process.execPath,["--input-type=module","-e",script,day,privateReport,resultPath,feedEvidencePath],
        {cwd:receiver,stdio:["ignore","inherit","inherit"],timeout:20*60*1000});
      const result=JSON.parse(read(resultPath));
      assertIsolatedSettlementResult(result,day,boundary.protectedCanonicalIds);
      const after=inventory();
      settlement=verifyNewFinalInventory({day,before,after,canonicalRows:candidateRows,held:boundary.protectedCanonicalIds,written:result.written});
      if(str(receiver,["diff","--name-only","HEAD"]))fail("settlement_modified_tracked_files");
      const added=str(receiver,["ls-files","--others","--exclude-standard"]).split("\n").filter(Boolean).sort();
      const expected=[...after.keys()].filter(name=>!before.has(name)).sort();
      const feedEvidence=JSON.parse(read(feedEvidencePath));
      const observations=replaySettlementFeed(feedEvidence,day);
      let replayed=0;
      for(const name of expected){
        const cid=name.slice(prefix.length,-5);
        const payload=JSON.parse(after.get(name));
        verifyIsolatedFinalProvenance(payload,candidateRows.find(row=>row.canonicalId===cid),day);
        if(verifySettlementFeedSource(payload,observations,day).verified)replayed++;
      }
      settlement={...settlement,provenance:"CANONICAL_TERMINAL_AND_PROVIDER_ID_BOUND",
        providerRawReplayVerified:expected.length>0&&replayed===expected.length,rawFeedReplayedFinalCount:replayed,rawFeedSha256:feedEvidence.sha256};

      if(JSON.stringify(added)!==JSON.stringify(expected))fail("settlement_unexpected_paths");
      if(!process.env.RUNNER_TEMP)fail("missing_evidence_directory");
      fs.writeFileSync(path.join(process.env.RUNNER_TEMP,"isolated-settlement-feed-evidence.json"),
        JSON.stringify(feedEvidence,null,2)+"\n",{flag:"wx",mode:0o600});
      if(str(source,["rev-parse","HEAD"])!==sourceHead||
        str(source,["status","--porcelain","--untracked-files=normal"])||
        !read(reportPath).equals(reportBytes)||
        !read(path.join(inputDirectory,"candidate-manifest.json")).equals(manifestBytes))fail("source_or_artifact_drift");
      const persistence=persistIsolatedSettlementEvidence({day,baseCommit:sourceHead,
        candidateCommit:m.candidateCommit,candidateTree:m.candidateTree,truthManifestSha256:sha(manifestBytes),
        reportBytes,feedEvidence,canonicalRows:candidateRows,held:boundary.protectedCanonicalIds,
        finals:new Map(expected.map(name=>[name,after.get(name)])),
        outputDirectory:path.join(process.env.RUNNER_TEMP,"isolated-settlement-candidate")});
      settlement={...settlement,persistence};
      // Only admitted finals are visible to the downstream preview.
      const settlementDirectory=path.join(process.env.RUNNER_TEMP,"isolated-settlement-candidate");
      const smBytes=read(path.join(settlementDirectory,"settlement-manifest.json"));
      const sm=JSON.parse(smBytes),admitted=new Set(sm.admitted.map(row=>row.path));
      for(const name of expected)if(!admitted.has(name))fs.unlinkSync(path.join(receiver,name));
      for(const name of admitted){
        const stored=read(path.join(settlementDirectory,"finals",path.basename(name)));
        if(!read(path.join(receiver,name)).equals(stored))fail("settlement_admitted_bytes_drift");
      }
      if(str(receiver,["rev-parse","HEAD"])!==m.candidateCommit||
        str(receiver,["diff","--name-only","HEAD"]))fail("publication_candidate_drift");
      // Invoke the existing preview builder in the same disposable receiver.
      // Its own preservation gates still apply; any failure prevents assembly.
      execFileSync(process.execPath,["engine-v1/jobs/run-exact-provider-isolated-preview.js",day,reportPath],
        {cwd:receiver,stdio:["ignore","inherit","inherit"],timeout:20*60*1000});
      const publicationDirectory=path.join(process.env.RUNNER_TEMP,"isolated-publication-candidate");
      const pmBytes=read(path.join(publicationDirectory,"manifest.json"));
      publicationPreview={status:"ISOLATED_PUBLICATION_SANDBOX_STAGED",manifestSha256:sha(pmBytes),
        candidateCommit:m.candidateCommit,settlementManifestSha256:sha(smBytes)};
      if(str(receiver,["diff","--name-only","HEAD"])||
        JSON.stringify(str(receiver,["ls-files","--others","--exclude-standard"]).split("\n").filter(Boolean).sort())!==JSON.stringify([...admitted].sort()))
        fail("publication_unexpected_mutation");

    }
    if(str(source,["rev-parse","HEAD"])!==sourceHead||
      str(source,["status","--porcelain","--untracked-files=normal"])||
      !read(reportPath).equals(reportBytes)||
      !read(path.join(inputDirectory,"candidate-manifest.json")).equals(manifestBytes))fail("source_or_artifact_drift");
    const verification={status:"ISOLATED_TRUTH_BUNDLE_VERIFIED",ok:true,dayKey:day,
      baseCommit:sourceHead,candidateCommit:m.candidateCommit,candidateTree:m.candidateTree,
      manifestSha256:sha(manifestBytes),bundleSha256:m.bundleSha256,fileCount:names.length,
      protectedCount:boundary.protectedCanonicalIds.length,runtimeSemantics,settlement,publicationPreview,
      authority:Object.freeze({productionWrite:false,publication:false,settlement:false})};
    if(independentUnifiedSemantics)verification.independentUnifiedSemantics=independentUnifiedSemantics;
    if(publicationPreview){
      verification.unified=persistUnifiedIsolatedCandidate({day,truthDirectory:inputDirectory,
        settlementDirectory:path.join(process.env.RUNNER_TEMP,"isolated-settlement-candidate"),
        publicationDirectory:path.join(process.env.RUNNER_TEMP,"isolated-publication-candidate"),
        reportBytes,verification,outputDirectory:path.join(process.env.RUNNER_TEMP,"isolated-unified-candidate")});
      verification.unifiedReadback=verifyUnifiedCandidateFromSource({source,day,reportPath,
        directory:path.join(process.env.RUNNER_TEMP,"isolated-unified-candidate"),
        expectedManifestSha256:verification.unified.manifestSha256});
    }
    return Object.freeze(verification);
  }finally{
    // Git may finish deferred housekeeping just after its foreground command.
    // Retry transient directory-removal races without suppressing a persistent
    // cleanup failure or weakening any verification assertion.
    fs.rmSync(temporary,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
}

// Fresh, offline receiver imports the packaged Git bundle again from the exact
// source. Never execute provider acquisition or publication in this replay.
export function verifyUnifiedCandidateFromSource({source,day,reportPath,directory,expectedManifestSha256}){
 const packageReport=path.join(directory,"conflict-report.json");
 const originalReport=read(reportPath);
 if(!read(packageReport).equals(originalReport))fail("unified_external_report_binding");
 const result=verifyIsolatedTruthCandidate({source,day,reportPath:packageReport,
   inputDirectory:path.join(directory,"truth"),executeSettlementPreview:false,
   unifiedPackage:{directory,expectedManifestSha256}});
 if(!read(reportPath).equals(originalReport)||!read(packageReport).equals(originalReport))fail("unified_external_report_drift");
 return result.independentUnifiedSemantics;
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [day,reportPath]=process.argv.slice(2);
  if(!process.env.RUNNER_TEMP||path.resolve(reportPath||".")!==path.resolve(process.env.RUNNER_TEMP,"exact-provider-conflict-report.json"))fail("invalid_invocation");
  const source=str(process.cwd(),["rev-parse","--show-toplevel"]);
  const inputDirectory=path.join(process.env.RUNNER_TEMP,"isolated-truth-candidate");
  const result=verifyIsolatedTruthCandidate({source,day,reportPath,inputDirectory});
  fs.writeFileSync(path.join(process.env.RUNNER_TEMP,"isolated-truth-verification.json"),JSON.stringify(result,null,2)+"\n",{flag:"wx",mode:0o600});
  console.log(JSON.stringify(result));
}
