import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {replaySettlementFeed,verifySettlementFeedSource} from "./isolated-settlement-feed-evidence.js";
import {verifyIsolatedFinalProvenance} from "./isolated-settlement-candidate.js";
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const fail=reason=>{throw Error("isolated_settlement_persistence:"+reason);};
const oid=x=>typeof x==="string"&&/^[a-f0-9]{40}$/u.test(x);
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/u.test(x);

// Persist only directly replayed single-provider Flashscore finals.
// A converged result also contains ESPN evidence, so Flashscore replay alone
// cannot grant full admission. Canonical fallbacks remain explicit holds.
// No production paths or Git refs are written by this module.
export function persistIsolatedSettlementEvidence({day,baseCommit,candidateCommit,candidateTree,
 truthManifestSha256,reportBytes,feedEvidence,canonicalRows,held,finals,outputDirectory}){
 if(!oid(baseCommit)||!oid(candidateCommit)||!oid(candidateTree)||!hex(truthManifestSha256)||
  !Buffer.isBuffer(reportBytes)||!Array.isArray(canonicalRows)||!Array.isArray(held)||
  !(finals instanceof Map)||fs.existsSync(outputDirectory))fail("invalid_input");
 const report=JSON.parse(reportBytes);
 if(report.dayKey!==day||report.status!=="BLOCKED_PENDING_EVIDENCE"||
   report.writesApplied!==0||report.authority?.publication!==false)fail("report_binding");
 const observations=replaySettlementFeed(feedEvidence,day);
 const byId=new Map(canonicalRows.map(row=>[row.canonicalId,row]));
 if(byId.size!==canonicalRows.length)fail("duplicate_canonical_id");
 const protectedIds=new Set(held),prefix="data/final-results/"+day+"/";
 const admitted=[],heldFinals=[],content=new Map();
 for(const [name,bytes] of [...finals].sort(([a],[b])=>a.localeCompare(b))){
  if(typeof name!=="string"||!name.startsWith(prefix)||name.includes("..")||
    !/^[A-Za-z0-9._~-]+\.json$/u.test(name.slice(prefix.length))||!Buffer.isBuffer(bytes))fail("invalid_final_path");
  const cid=name.slice(prefix.length,-5),row=byId.get(cid),payload=JSON.parse(bytes);
  if(!row||protectedIds.has(cid)||payload.matchId!==cid||payload.dayKey!==day||
    payload.schema!=="ai-matchlab.verified-final-result.v1"||payload.verifiedFinalTruth!==true||
    payload.leagueSlug!==row.leagueSlug||!Number.isInteger(payload.scoreHome)||payload.scoreHome<0||
    !Number.isInteger(payload.scoreAway)||payload.scoreAway<0||
    payload.scoreKey!==payload.scoreHome+"-"+payload.scoreAway)fail("invalid_final");
  verifyIsolatedFinalProvenance(payload,row,day);
  const proof=verifySettlementFeedSource(payload,observations,day);
  const record={canonicalId:cid,path:name,sha256:sha(bytes),bytes:bytes.length,method:payload.source};
  if(payload.source!=="flashscore_same_day_exact_team_match"||!proof.verified){
    heldFinals.push({...record,reason:payload.source==="terminal_score_sources_converged"?
      "ESPN_RAW_EVIDENCE_REQUIRED":"CANONICAL_FALLBACK_RAW_EVIDENCE_REQUIRED"});
    continue;
  }
  admitted.push({...record,rawObservationCount:proof.observationCount});
  content.set(cid+".json",Buffer.from(bytes));
 }
 const feedBytes=Buffer.from(JSON.stringify(feedEvidence,null,2)+"\n");
 const manifest={schema:"ai-matchlab.isolated-settlement-evidence.v1",dayKey:day,baseCommit,candidateCommit,
  candidateTree,truthManifestSha256,reportSha256:sha(reportBytes),rawFeedSha256:feedEvidence.sha256,
  feedEvidenceSha256:sha(feedBytes),admitted,heldFinals,protectedCanonicalIds:[...protectedIds].sort(),
  authority:{productionWrite:false,publication:false,settlement:false}};
 fs.mkdirSync(outputDirectory,{mode:0o700});
 try{
  fs.mkdirSync(path.join(outputDirectory,"finals"),{mode:0o700});
  const write=(file,bytes)=>{
   fs.writeFileSync(file,bytes,{flag:"wx",mode:0o600});
   if(!fs.readFileSync(file).equals(bytes))fail("readback_mismatch");
  };
  for(const [name,bytes] of content)write(path.join(outputDirectory,"finals",name),bytes);
  write(path.join(outputDirectory,"feed-evidence.json"),feedBytes);
  write(path.join(outputDirectory,"settlement-manifest.json"),Buffer.from(JSON.stringify(manifest,null,2)+"\n"));
  return Object.freeze({status:"ISOLATED_SETTLEMENT_EVIDENCE_SAVED",admittedCount:admitted.length,
   heldCount:heldFinals.length,manifestSha256:sha(fs.readFileSync(path.join(outputDirectory,"settlement-manifest.json"))),
   authority:manifest.authority});
 }catch(error){fs.rmSync(outputDirectory,{recursive:true,force:true});throw error;}
}
