import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {verifyRetrospectiveAdmission} from "../core/isolated-retrospective-admission.js";
import {buildRetrospectiveNativeProjection} from "../core/isolated-retrospective-native-projection.js";
import {verifyRetrospectivePreview} from "../core/isolated-retrospective-materializer.js";
import {applyIsolatedRuntimeSandbox} from "../storage/json-db.js";
import {verifyRetrospectiveSettlement} from "../core/isolated-retrospective-settlement.js";
import {buildRetrospectivePublication} from "../core/isolated-retrospective-publication.js";
import {buildIsolatedPublicationIdentityOverlay} from "../core/isolated-publication-inputs.js";
import {getProductionIdentityResolver} from "../core/production-identity-resolver-runtime.js";
const root=process.env.RUNNER_TEMP;
assert(root);
const out=path.join(root,"operational-evidence"),day="2026-12-01",sourceCommit="c6acce1fad66aa1f153f751587746f8fcdf071eb";
const read=name=>fs.readFileSync(path.join(out,name));
const json=name=>JSON.parse(read(name));
const sha=b=>createHash("sha256").update(b).digest("hex");
const digest=x=>sha(Buffer.from(JSON.stringify(x)));
const git=args=>execFileSync("git",["-C","../frozen-input",...args],{maxBuffer:128*1024*1024});
assert.equal(git(["rev-parse","HEAD"]).toString().trim(),sourceCommit);
const canonicalPrefix="data/canonical-fixtures/"+day+"/",finalPrefix="data/final-results/"+day+"/",snapshotPrefix="data/deploy-snapshots/"+day+"/";
const names=prefixes=>git(["ls-tree","-r","--name-only",sourceCommit,"--",...prefixes]).toString().trim().split("\n").filter(Boolean).sort();
const blob=name=>git(["show",sourceCommit+":"+name]);
const rows=[],existingFinals=new Map(),inventory=[];
for(const name of names([canonicalPrefix,finalPrefix])){
 const bytes=blob(name);
 inventory.push({path:name,bytes:bytes.length,sha256:sha(bytes)});
 if(name.startsWith(canonicalPrefix)){
  const payload=JSON.parse(bytes);assert.equal(payload.dayKey,day);assert.equal(payload.leagueSlug,path.basename(name,".json"));assert(payload.fixtures.every(r=>r.leagueSlug===payload.leagueSlug));rows.push(...payload.fixtures);
 }else existingFinals.set(path.basename(name,".json"),bytes);
}
const evidence=JSON.parse(fs.readFileSync(path.join(root,"reviewed-wire-input","operational-evidence","historical-feed-evidence.json")));
assert.equal(evidence.sha256,"048d97fcb4c0d34619a9dab167dbff7ad402a09b7931639494512e0a25af0d63");
const input={day,evidence,reportBytes:fs.readFileSync(path.join(root,"frozen-incident","exact-provider-conflict-report.json")),rows,existingFinals};
const plan=json("retrospective-admission-plan.json"),admission=json("retrospective-admission-receipt.json");
assert.equal(sha(read("retrospective-admission-plan.json")),"38f60d2501078466c0faa41231e44ee75b29d4423b1403aa1c18de9a1908362a");
assert.deepEqual(inventory,admission.inventory);
const checked=verifyRetrospectiveAdmission(plan,input);
assert.equal(checked.admittedCount,28);assert.equal(checked.heldCount,58);
const material=json("retrospective-materialization-receipt.json");
verifyRetrospectivePreview({preview:json("retrospective-materialization-preview.json"),plan,input,expectedManifestSha256:material.manifestSha256});
const projection=buildRetrospectiveNativeProjection({plan,input}),canonicalRows=json("retrospective-native-canonical.json");
projection.boundary.verifyCandidateRows(canonicalRows);
const runtimeBytes=blob("data/fixtures.json"),runtimeBefore=JSON.parse(runtimeBytes),runtimeAfter=json("retrospective-native-runtime.json");
const native=json("retrospective-native-receipt.json"),clock=json("retrospective-runtime-clock.json");
assert.equal(sha(runtimeBytes),native.runtimeBeforeSha256);
assert.equal(sha(read("retrospective-native-runtime.json")),native.runtimeAfterSha256);
assert.equal(digest(canonicalRows),native.canonicalRowsSha256);
assert.equal(new Date(clock.syncedAt).toISOString(),clock.syncedAt);
const normalized=canonicalRows.map(row=>({...row,matchId:String(row.matchId||row.id||row.eventId||"").trim(),matchKey:String(row.matchKey||"").trim()||row.matchKey||null,dayKey:String(row.dayKey),state:row.state||"staging",source:row.source||"canonical-fixtures",sources:{...(row.sources&&typeof row.sources==="object"?row.sources:{}),canonicalFixtures:{sourceFile:"canonical-fixtures/"+day+"/"+row.leagueSlug+".json",syncedAt:clock.syncedAt}},meta:{...(row.meta&&typeof row.meta==="object"?row.meta:{}),canonicalFixtureSync:true}}));
const sandbox=fs.mkdtempSync(path.join(os.tmpdir(),"aiml-runtime-isolation-"));
try{
 const db=path.join(sandbox,"fixtures.json");fs.writeFileSync(db,runtimeBytes,{flag:"wx"});
 applyIsolatedRuntimeSandbox({directory:sandbox,canonicalRows:normalized,protectedCanonicalIds:projection.boundary.protectedCanonicalIds,expectedBytes:runtimeBytes});
 assert(fs.readFileSync(db).equals(read("retrospective-native-runtime.json")),"runtime_byte_replay_mismatch");
}finally{fs.rmSync(sandbox,{recursive:true,force:true});}
const settlement=json("retrospective-settlement-sandbox.json"),settlementReceipt=json("retrospective-settlement-receipt.json"),pubReceipt=json("retrospective-publication-receipt.json");
const settlementArgs={plan,input,canonicalRows,runtimeBefore,runtimeAfter,generatedAt:settlement.manifest.generatedAt};
assert.equal(sha(read("retrospective-settlement-sandbox.json")),settlementReceipt.settlementFileSha256);
verifyRetrospectiveSettlement({...settlementArgs,candidate:settlement,expectedManifestSha256:settlementReceipt.manifestSha256});
// The baseline is the manifest-declared release inventory, not every
// tracked file in the snapshot directory (which may contain ancillary data).
const manifestBytes=blob(snapshotPrefix+"manifest.json"),baselineManifest=JSON.parse(manifestBytes);
const baselineNames=["manifest.json",...Object.keys(baselineManifest.fileHashes),...baselineManifest.details.map(r=>"details/"+r.file)];
assert.equal(new Set(baselineNames).size,baselineNames.length,"duplicate baseline member");
assert.equal(baselineNames.length,92);
assert.equal(sha(manifestBytes),pubReceipt.baselineManifestSha256);
const trackedNames=names([snapshotPrefix]).map(name=>name.slice(snapshotPrefix.length));
const tracked=new Set(trackedNames);
assert(baselineNames.every(name=>/^(?:[A-Za-z0-9._~-]+\.json|details\/[A-Za-z0-9._~-]+\.json)$/u.test(name)&&!name.includes("..")&&tracked.has(name)),"missing or unsafe baseline member");
const ancillary=trackedNames.filter(name=>!baselineNames.includes(name));
console.log(JSON.stringify({status:"RETROSPECTIVE_BASELINE_INVENTORY_CLASSIFIED",declaredCount:baselineNames.length,trackedCount:trackedNames.length,ancillary}));
const baseline=new Map(baselineNames.map(name=>[name,blob(snapshotPrefix+name)]));
assert.equal(baseline.size,pubReceipt.baselineInventoryCount);
const publication=buildRetrospectivePublication({settlementArgs,settlement,settlementManifestSha256:settlementReceipt.manifestSha256,baseline,overlay:buildIsolatedPublicationIdentityOverlay(getProductionIdentityResolver())});
const dir=path.join(out,"retrospective-publication");
function walk(dir,prefix=""){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{assert(!e.isSymbolicLink());const name=prefix+e.name;return e.isDirectory()?walk(path.join(dir,e.name),name+"/"):(assert(e.isFile()),[name]);});}
const expected=publication.preview.candidateFiles.map(r=>r.name).sort();
assert.deepEqual(walk(dir).sort(),expected);
for(const row of publication.preview.candidateFiles)assert(fs.readFileSync(path.join(dir,row.name)).equals(Buffer.from(row.contentBase64,"base64")),"publication_byte_replay_mismatch:"+row.name);
assert.equal(publication.receipt.candidateManifestSha256,pubReceipt.candidateManifestSha256);
for(const receipt of [admission,material,native,settlementReceipt,pubReceipt]){assert.equal(receipt.codeCommit,process.env.CANDIDATE_SHA);assert.equal(receipt.sourceCommit,sourceCommit);}
assert.equal(expected.length,92);assert.equal(publication.receipt.finalCount,28);assert.equal(publication.receipt.heldCount,58);
const result={status:"RETROSPECTIVE_UNIFIED_RECEIVER_VERIFIED",sourceCommit,codeCommit:process.env.CANDIDATE_SHA,canonicalCount:86,finalCount:28,heldCount:58,publicationFiles:expected.length,runtimeByteReplay:true,publicationByteReplay:true,candidateManifestSha256:pubReceipt.candidateManifestSha256,authority:{productionWrite:false,publication:false,settlement:false},fullOperationalCoverage:false};
fs.writeFileSync(path.join(out,"retrospective-unified-receiver.json"),JSON.stringify(result,null,2)+"\n",{flag:"wx"});
console.log(JSON.stringify(result));
