import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {canonicalBufferSha256,validateDeploySnapshotManifest} from "./deploy-snapshot-release-contract.js";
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
export function persistUnifiedIsolatedCandidate({day,truthDirectory,settlementDirectory,publicationDirectory,reportBytes,verification,outputDirectory}){
 if(fs.existsSync(outputDirectory)||!Buffer.isBuffer(reportBytes)||verification?.ok!==true||
   verification.status!=="ISOLATED_TRUTH_BUNDLE_VERIFIED"||verification.dayKey!==day||
   verification.runtimeSemantics?.status!=="ISOLATED_RUNTIME_SEMANTICS_VERIFIED"||
   verification.settlement?.persistence?.status!=="ISOLATED_SETTLEMENT_EVIDENCE_SAVED"||
   verification.authority?.productionWrite!==false||verification.authority?.publication!==false)
   fail("verification_binding");
 const truth=inventory(truthDirectory),settlement=inventory(settlementDirectory),publication=inventory(publicationDirectory);
 const get=(map,name)=>{if(!map.has(name))fail("missing:"+name);return map.get(name);};
 const tmBytes=get(truth,"candidate-manifest.json"),tm=JSON.parse(tmBytes);
 const smBytes=get(settlement,"settlement-manifest.json"),sm=JSON.parse(smBytes);
 const pmBytes=get(publication,"manifest.json"),pm=JSON.parse(pmBytes);
 if(!oid(tm.candidateCommit)||!oid(tm.baseCommit)||!oid(tm.candidateTree)||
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
 if(!validateDeploySnapshotManifest(pm,day).ok||sha(pmBytes)!==verification.publicationPreview?.manifestSha256||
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
 const files=new Map([["conflict-report.json",reportBytes],["verification.json",Buffer.from(JSON.stringify(verification,null,2)+"\n")]]);
 for(const [family,map] of [["truth",truth],["settlement",settlement],["publication",publication]])
  for(const [name,bytes] of map)files.set(family+"/"+name,bytes);
 const manifest={schema:"ai-matchlab.isolated-unified-candidate.v1",dayKey:day,baseCommit:tm.baseCommit,candidateCommit:tm.candidateCommit,
 candidateTree:tm.candidateTree,settlementHeldCount:sm.heldFinals.length,
 files:[...files].sort(([a],[b])=>a.localeCompare(b)).map(([name,b])=>({name,bytes:b.length,sha256:sha(b)})),
 authority:{productionWrite:false,publication:false,settlement:false}};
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
