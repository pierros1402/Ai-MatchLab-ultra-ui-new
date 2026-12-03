import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {canonicalBufferSha256,validateDeploySnapshotManifest} from "./deploy-snapshot-release-contract.js";
import {replaySettlementFeed,verifySettlementFeedSource} from "./isolated-settlement-feed-evidence.js";
import {assessDetailStatusState} from "./detail-status-sync.js";
const sha=b=>createHash("sha256").update(b).digest("hex");
const fail=reason=>{throw Error("isolated_unified_candidate:"+reason);};
const read=file=>{if(!fs.lstatSync(file).isFile())fail("invalid_file");return fs.readFileSync(file);};
const oid=x=>typeof x==="string"&&/^[a-f0-9]{40}$/u.test(x);
function inventory(root,relative=""){
 const out=new Map();
 if(!fs.lstatSync(root).isDirectory())fail("invalid_directory");
 for(const name of fs.readdirSync(root).sort()){
  if(!/^[A-Za-z0-9._~-]+$/u.test(name)||name.includes(".."))fail("invalid_name");
  const file=path.join(root,name),key=relative+name,stat=fs.lstatSync(file);
  if(stat.isDirectory())for(const [k,b] of inventory(file,key+"/"))out.set(k,b);
  else if(stat.isFile())out.set(key,read(file));
  else fail("invalid_file_type");
 }
 return out;
}
// Bundle all evidence families under a single digest inventory. No executable
// release schema is produced. Publication remains a non-authorized preview.
function collectUnifiedCandidate({day,truthDirectory,settlementDirectory,publicationDirectory,reportBytes,verification}){
 if(!Buffer.isBuffer(reportBytes)||verification?.ok!==true||
   verification.status!=="ISOLATED_TRUTH_BUNDLE_VERIFIED"||verification.dayKey!==day||
   verification.runtimeSemantics?.status!=="ISOLATED_RUNTIME_SEMANTICS_VERIFIED"||
   verification.settlement?.persistence?.status!=="ISOLATED_SETTLEMENT_EVIDENCE_SAVED"||
   verification.authority?.productionWrite!==false||verification.authority?.publication!==false||verification.authority?.settlement!==false)
   fail("verification_binding");
 const truth=inventory(truthDirectory),settlement=inventory(settlementDirectory),publication=inventory(publicationDirectory);
 const get=(map,name)=>{if(!map.has(name))fail("missing:"+name);return map.get(name);};
 const tmBytes=get(truth,"candidate-manifest.json"),tm=JSON.parse(tmBytes);
 const smBytes=get(settlement,"settlement-manifest.json"),sm=JSON.parse(smBytes);
 const pmBytes=get(publication,"manifest.json"),pm=JSON.parse(pmBytes);
 if(tm.schema!=="ai-matchlab.isolated-truth-candidate.v1"||sm.schema!=="ai-matchlab.isolated-settlement-evidence.v1"||
   !oid(tm.candidateCommit)||!oid(tm.baseCommit)||!oid(tm.candidateTree)||
   tm.dayKey!==day||sm.dayKey!==day||tm.candidateCommit!==verification.candidateCommit||
   tm.baseCommit!==verification.baseCommit||tm.candidateTree!==verification.candidateTree||
   sha(tmBytes)!==verification.manifestSha256||sm.truthManifestSha256!==sha(tmBytes)||
   sm.candidateCommit!==tm.candidateCommit||sm.baseCommit!==tm.baseCommit||sm.candidateTree!==tm.candidateTree||
   tm.reportSha256!==sha(reportBytes)||sm.reportSha256!==sha(reportBytes)||
   sha(smBytes)!==verification.settlement.persistence.manifestSha256||
   sha(get(settlement,"feed-evidence.json"))!==sm.feedEvidenceSha256||
   !Array.isArray(sm.admitted)||!Array.isArray(sm.heldFinals)||
   ![tm,sm].every(m=>m.authority?.productionWrite===false&&m.authority?.publication===false&&m.authority?.settlement===false))
   fail("cross_family_binding");
 if(tm.bundleSha256===null?truth.size!==1:truth.size!==2||sha(get(truth,"truth-candidate.bundle"))!==tm.bundleSha256)fail("truth_bundle_binding");
 const expectedSettlement=new Set(["settlement-manifest.json","feed-evidence.json"]);
 for(const row of sm.admitted){
  const name="finals/"+row.canonicalId+".json",b=get(settlement,name);
  if(expectedSettlement.has(name)||row.path!=="data/final-results/"+day+"/"+row.canonicalId+".json"||
    sha(b)!==row.sha256||b.length!==row.bytes)fail("settlement_file_binding");
  expectedSettlement.add(name);
 }
 if(settlement.size!==expectedSettlement.size||[...settlement.keys()].some(n=>!expectedSettlement.has(n)))fail("settlement_inventory");
 if(pm.version!=="deploy-snapshot-v2"||!validateDeploySnapshotManifest(pm,day).ok||sha(pmBytes)!==verification.publicationPreview?.manifestSha256||
    verification.publicationPreview?.status!=="ISOLATED_PUBLICATION_SANDBOX_STAGED"||
    verification.publicationPreview?.candidateCommit!==tm.candidateCommit||
    verification.publicationPreview?.settlementManifestSha256!==sha(smBytes))fail("publication_binding");
 const expectedPublication=new Set(["manifest.json"]);
 for(const [name,digest] of Object.entries(pm.fileHashes||{})){
  if(canonicalBufferSha256(get(publication,name))!==digest)fail("publication_file_binding");
  expectedPublication.add(name);
 }
 for(const row of pm.details){
  const name="details/"+row.file,b=get(publication,name);
  if(canonicalBufferSha256(b)!==row.sha256||b.length!==row.bytes)fail("publication_detail_binding");
  expectedPublication.add(name);
 }
 if(publication.size!==expectedPublication.size||[...publication.keys()].some(n=>!expectedPublication.has(n)))fail("publication_inventory");
 const fixtures=JSON.parse(get(publication,"fixtures.json"));
 if(fixtures.date!==day||!Array.isArray(fixtures.fixtures)||fixtures.fixtures.length!==pm.details.length||
   fixtures.fixtures.length!==pm.counts.fixtures)fail("publication_fixture_inventory");
 const byId=new Map(fixtures.fixtures.map(row=>[row.canonicalId,row]));
 if(byId.size!==fixtures.fixtures.length||pm.details.some(row=>!byId.has(row.file.slice(0,-5)))||
   !Array.isArray(sm.protectedCanonicalIds)||new Set(sm.protectedCanonicalIds).size!==sm.protectedCanonicalIds.length||
   sm.protectedCanonicalIds.some(id=>!byId.has(id)))fail("publication_fixture_membership");
 const feed=JSON.parse(get(settlement,"feed-evidence.json"));
 const observations=replaySettlementFeed(feed,day);
 if(feed.sha256!==sm.rawFeedSha256)fail("settlement_raw_feed_binding");
 const held=new Set(sm.protectedCanonicalIds),seen=new Set();
 for(const row of sm.admitted){
  const final=JSON.parse(get(settlement,"finals/"+row.canonicalId+".json")),fixture=byId.get(row.canonicalId);
  if(seen.has(row.canonicalId)||held.has(row.canonicalId)||!fixture||fixture.status!=="FT"||
    final.schema!=="ai-matchlab.verified-final-result.v1"||final.verifiedFinalTruth!==true||
    final.matchId!==row.canonicalId||final.dayKey!==day||final.leagueSlug!==fixture.leagueSlug||
    !Number.isInteger(final.scoreHome)||final.scoreHome<0||!Number.isInteger(final.scoreAway)||final.scoreAway<0||
    fixture.scoreHome!==final.scoreHome||fixture.scoreAway!==final.scoreAway||
    final.source!=="flashscore_same_day_exact_team_match"||row.method!==final.source||
    !Number.isSafeInteger(row.rawObservationCount)||row.rawObservationCount<1)
   fail("settlement_publication_truth_mismatch");
  const proof=verifySettlementFeedSource(final,observations,day);
  if(!proof.verified||proof.observationCount!==row.rawObservationCount)fail("settlement_replay_binding");
  const detail=JSON.parse(get(publication,"details/"+row.canonicalId+".json"));
  const state=assessDetailStatusState(detail,fixture);
  if(detail.basic?.canonicalId!==row.canonicalId||detail.basic?.status!=="FT"||
    detail.basic.scoreHome!==final.scoreHome||detail.basic.scoreAway!==final.scoreAway||
    !state.ok||state.changed)fail("settlement_detail_truth_mismatch");
  seen.add(row.canonicalId);
 }
 for(const row of sm.heldFinals){
  if(seen.has(row.canonicalId)||!byId.has(row.canonicalId)||held.has(row.canonicalId))
   fail("settlement_held_inventory");
  seen.add(row.canonicalId);
 }
 const files=new Map([["conflict-report.json",reportBytes],["verification.json",Buffer.from(JSON.stringify(verification,null,2)+"\n")]]);
 for(const [family,map] of [["truth",truth],["settlement",settlement],["publication",publication]])
  for(const [name,bytes] of map)files.set(family+"/"+name,bytes);
 const manifest={schema:"ai-matchlab.isolated-unified-candidate.v1",dayKey:day,baseCommit:tm.baseCommit,candidateCommit:tm.candidateCommit,
 candidateTree:tm.candidateTree,settlementHeldCount:sm.heldFinals.length,
 files:[...files].sort(([a],[b])=>a.localeCompare(b)).map(([name,b])=>({name,bytes:b.length,sha256:sha(b)})),
 authority:{productionWrite:false,publication:false,settlement:false}};
 return {files,manifest};
}

// Read back from a separate receiver using an externally supplied manifest digest.
// This checks the package inventory and cross-family bindings, not release authority.
export function verifyUnifiedIsolatedCandidate({day,directory,expectedManifestSha256}){
 const actual=inventory(directory),manifestBytes=actual.get("unified-manifest.json");
 if(!manifestBytes||typeof expectedManifestSha256!=="string"||
   sha(manifestBytes)!==expectedManifestSha256)fail("unified_manifest_digest");
 const verification=JSON.parse(actual.get("verification.json")||"null");
 const reportBytes=actual.get("conflict-report.json");
 const {files,manifest}=collectUnifiedCandidate({day,truthDirectory:path.join(directory,"truth"),
  settlementDirectory:path.join(directory,"settlement"),publicationDirectory:path.join(directory,"publication"),
  reportBytes,verification});
 const expected=Buffer.from(JSON.stringify(manifest,null,2)+"\n");
 if(!manifestBytes.equals(expected)||actual.size!==files.size+1||
   [...files].some(([name,bytes])=>!actual.get(name)?.equals(bytes)))fail("unified_inventory");
 return Object.freeze({ok:true,status:"ISOLATED_UNIFIED_PACKAGE_VERIFIED",
  manifestSha256:expectedManifestSha256,fileCount:files.size,authority:manifest.authority});
}

export function persistUnifiedIsolatedCandidate(args){
 const {outputDirectory}=args;
 if(fs.existsSync(outputDirectory))fail("verification_binding");
 const {files,manifest}=collectUnifiedCandidate(args);
 fs.mkdirSync(outputDirectory,{mode:0o700});
 try{
  for(const [name,b] of files){
   const file=path.join(outputDirectory,name);fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
   fs.writeFileSync(file,b,{flag:"wx",mode:0o600});if(!read(file).equals(b))fail("readback");
  }
  const bytes=Buffer.from(JSON.stringify(manifest,null,2)+"\n");
  fs.writeFileSync(path.join(outputDirectory,"unified-manifest.json"),bytes,{flag:"wx",mode:0o600});
  return {status:"ISOLATED_UNIFIED_CANDIDATE_SAVED",manifestSha256:sha(bytes),fileCount:files.size,authority:manifest.authority};
 }catch(error){fs.rmSync(outputDirectory,{recursive:true,force:true});throw error;}
}
