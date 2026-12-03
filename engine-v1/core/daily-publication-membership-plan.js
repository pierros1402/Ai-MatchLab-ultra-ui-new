import {createHash} from "node:crypto";
import {isDeepStrictEqual as equal} from "node:util";
import {validateDeploySnapshotManifest,canonicalBufferSha256,canonicalTextBuffer} from "./deploy-snapshot-release-contract.js";
import {validatePlanCShadowExportPayload,validatePlanCShadowPreservedAudit} from "../value/plan-c-shadow-export.js";
import {buildExactProviderIsolationBoundary} from "./exact-provider-isolation-boundary.js";
const fail=x=>{throw Error("daily_publication_membership:"+x);};
const sha=b=>createHash("sha256").update(b).digest("hex");
const id=x=>typeof x==="string"&&/^[A-Za-z0-9._~-]+$/u.test(x)&&!x.includes("..");
const authority=()=>({productionWrite:false,publication:false,settlement:false,valueWrite:false,fixtureAdmission:false,fixtureRemoval:false});
function identity(row,day){
 if(!id(row?.canonicalId)||row.dayKey!==day||!id(row.leagueSlug)||row.matchId!==row.canonicalId||
 typeof row.homeTeam!=="string"||!row.homeTeam.trim()||typeof row.awayTeam!=="string"||!row.awayTeam.trim()||
 !Number.isFinite(Date.parse(row.kickoffUtc)))fail("invalid_identity");
 return {canonicalId:row.canonicalId,leagueSlug:row.leagueSlug,homeTeam:row.homeTeam,awayTeam:row.awayTeam,kickoffMs:Date.parse(row.kickoffUtc),
 providerIds:row.providerIds??{},providerTeamIds:row.providerTeamIds??{}};
}
function index(rows,day){
 if(!Array.isArray(rows))fail("invalid_rows");
 const byId=new Map(),aliases=new Map();
 for(const row of rows){
  const key=identity(row,day);
  if(byId.has(key.canonicalId))fail("duplicate_canonical_id");
  byId.set(key.canonicalId,key);
  if(!key.providerIds||typeof key.providerIds!=="object"||Array.isArray(key.providerIds))fail("invalid_provider_ids");
  for(const [provider,native] of Object.entries(key.providerIds)){
   if(!id(provider)||typeof native!=="string"||!native.trim()||native.trim()!==native)fail("invalid_provider_alias");
   const alias=JSON.stringify([provider,native]);
   if(aliases.has(alias)&&aliases.get(alias)!==key.canonicalId)fail("provider_alias_collision");
   aliases.set(alias,key.canonicalId);
  }
 }
 return {byId,aliases};
}
// Plan only: no builder invocation, no admission of new identities, no
// deletion, no changed Value payload, and no authority from a green receipt.
export function planDailyPublicationMembership({day,canonicalRows,report,baseline}){
 if(!/^\d{4}-\d{2}-\d{2}$/u.test(day)||!(baseline instanceof Map))fail("invalid_input");
 const boundary=buildExactProviderIsolationBoundary({dayKey:day,report,rows:canonicalRows});
 const current=index(canonicalRows,day);
 const get=n=>{const b=baseline.get(n);if(!Buffer.isBuffer(b))fail("missing:"+n);return b;};
 const json=n=>JSON.parse(get(n));
 const manifest=json("manifest.json");
 if(manifest.version!=="deploy-snapshot-v2"||!validateDeploySnapshotManifest(manifest,day).ok)fail("invalid_manifest");
 const families=["fixtures.json","value.json","value-audit.json","plan-c-shadow.json","plan-c-shadow-audit.json"];
 if(Object.keys(manifest.fileHashes).some(n=>!families.includes(n)))fail("unsupported_family");
 if(Boolean(manifest.fileHashes["plan-c-shadow.json"])!==Boolean(manifest.fileHashes["plan-c-shadow-audit.json"]))fail("plan_c_pair");
 const names=["manifest.json",...Object.keys(manifest.fileHashes),...manifest.details.map(d=>"details/"+d.file)].sort();
 if(new Set(names).size!==names.length||!equal(names,[...baseline.keys()].sort()))fail("baseline_inventory");
 for(const [n,digest] of Object.entries(manifest.fileHashes))if(canonicalBufferSha256(get(n))!==digest)fail("baseline_hash:"+n);
 const prior=json("fixtures.json");
 if(prior.date!==day||prior.ok!==true||prior.count!==prior.fixtures?.length||manifest.counts.fixtures!==prior.count)fail("baseline_fixture_count");
 const previous=index(prior.fixtures,day);
 const detailIds=manifest.details.map(d=>{
  const b=get("details/"+d.file);
  if(canonicalTextBuffer(b).length!==d.bytes||canonicalBufferSha256(b)!==d.sha256)fail("baseline_detail:"+d.file);
  const cid=d.file.slice(0,-5);
  if(!previous.byId.has(cid)||JSON.parse(b).basic?.canonicalId!==cid)fail("detail_identity:"+cid);
  return cid;
 }).sort();
 if(!equal(detailIds,[...previous.byId.keys()].sort()))fail("detail_membership");
 const value=json("value.json");
 if(value.date!==day||value.ok!==true||!Array.isArray(value.picks)||value.count!==value.picks.length)fail("value_contract");
 const references=new Set();
 for(const pick of value.picks){
  if(!previous.byId.has(pick.matchId))fail("orphan_value_pick");
  references.add(pick.matchId);
 }
 if(baseline.has("value-audit.json")&&json("value-audit.json").date!==day)fail("value_audit_day");
 if(baseline.has("plan-c-shadow.json")){
  const payload=json("plan-c-shadow.json");
  if(!validatePlanCShadowExportPayload(payload,day).ok||!validatePlanCShadowPreservedAudit(json("plan-c-shadow-audit.json"),payload,day).ok)fail("plan_c_contract");
  for(const entry of payload.entries){
   const cid=entry.prediction.canonicalFixtureId;
   if(!previous.byId.has(cid))fail("orphan_plan_c_entry");
   references.add(cid);
  }
 }
 const protectedIds=new Set(boundary.protectedCanonicalIds),blockers=[],matched=[],newHeld=[],missingHeld=[];
 for(const [alias,cid] of current.aliases)if(previous.aliases.has(alias)&&previous.aliases.get(alias)!==cid)blockers.push({code:"CROSS_POPULATION_ALIAS_COLLISION",canonicalId:cid,priorCanonicalId:previous.aliases.get(alias),alias:JSON.parse(alias)});
 for(const [cid,now] of current.byId){
  const old=previous.byId.get(cid);
  if(!old){newHeld.push(cid);blockers.push({code:protectedIds.has(cid)?"NEW_PROTECTED_FIXTURE":"NEW_FIXTURE_ADMISSION_REQUIRED",canonicalId:cid});continue;}
  if(!equal(now,old))blockers.push({code:"EXACT_IDENTITY_DRIFT",canonicalId:cid});
  else matched.push(cid);
 }
 for(const cid of previous.byId.keys())if(!current.byId.has(cid)){
  missingHeld.push(cid);blockers.push({code:references.has(cid)?"MISSING_FROZEN_SELECTION_FIXTURE":"MISSING_PUBLISHED_FIXTURE",canonicalId:cid});
 }
 const sorted=x=>[...x].sort();
 blockers.sort((a,b)=>JSON.stringify(a)<JSON.stringify(b)?-1:JSON.stringify(a)>JSON.stringify(b)?1:0);
 return {schema:"ai-matchlab.daily-publication-membership-plan.v1",dayKey:day,
 status:blockers.length?"PUBLICATION_MEMBERSHIP_HOLD":"PUBLICATION_MEMBERSHIP_PARITY_VERIFIED",
 canonicalCount:current.byId.size,publishedCount:previous.byId.size,matched:sorted(matched),newHeld:sorted(newHeld),missingHeld:sorted(missingHeld),
 protectedCanonicalIds:sorted(protectedIds),frozenSelectionFixtureIds:sorted(references),blockers,
 canonicalRowsSha256:sha(Buffer.from(JSON.stringify(canonicalRows))),reportSha256:sha(Buffer.from(JSON.stringify(report))),
 baselineFiles:names.map(name=>({name,bytes:get(name).length,sha256:sha(get(name))})),authority:authority()};
}
export function verifyDailyPublicationMembership({plan,...input}){
 const replay=planDailyPublicationMembership(input);
 if(!equal(plan,replay))fail("semantic_replay_mismatch");
 return replay;
}

 // A parity receipt is an input to a diagnostic preview, never a production grant.
export function selectDailySettlementPreview({plan,...input}){
 if(plan===null)return false;
 const replay=verifyDailyPublicationMembership({plan,...input});
 return replay.status==="PUBLICATION_MEMBERSHIP_PARITY_VERIFIED"&&replay.blockers.length===0&&
 replay.newHeld.length===0&&replay.missingHeld.length===0&&replay.matched.length===replay.canonicalCount&&
 replay.canonicalCount===replay.publishedCount;
}
