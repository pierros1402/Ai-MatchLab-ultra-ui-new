import {createHash} from "node:crypto";
import {parseFlashscoreFeed} from "../odds/flashscore-fixtures-source.js";
const sha=b=>createHash("sha256").update(b).digest("hex");
const fail=reason=>{throw Error("isolated_settlement_feed_evidence:"+reason);};
const url="https://2.flashscore.ninja/2/x/feed/f_1_0_3_en_1";
const dayOf=value=>new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Athens",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(value));

// Capture the exact response bytes used by this invocation. Do not retain
// request headers or credentials. The ordinary provider adapter is unchanged.
export async function captureSettlementFeed({offsets=[0],day,fetchImpl=fetch}={}){
 if(!Array.isArray(offsets)||offsets.length!==1||offsets[0]!==0||
   !/^\d{4}-\d{2}-\d{2}$/u.test(day||""))fail("invalid_request");
 const response=await fetchImpl(url,{redirect:"error",signal:AbortSignal.timeout(15000),
  headers:{"x-fsign":"SW9D1eZo","user-agent":"Mozilla/5.0","referer":"https://www.flashscore.com/"}});
 if(!response.ok||response.status!==200)fail("http_failure");
 const bytes=Buffer.from(await response.arrayBuffer());
 if(bytes.length<11||bytes.length>32*1024*1024)fail("response_size");
 const observedAt=new Date().toISOString();
 if(dayOf(observedAt)!==day)fail("offset_day_mismatch");
 const evidence={schema:"ai-matchlab.isolated-settlement-feed.v1",dayKey:day,provider:"flashscore",
  requestedOffset:0,url,httpStatus:200,observedAt,bytes:bytes.length,sha256:sha(bytes),contentBase64:bytes.toString("base64")};
 const observations=replaySettlementFeed(evidence,day);
 const seen=new Set(),rows=[];
 for(const row of observations)if(!seen.has(row.matchId)){seen.add(row.matchId);rows.push(row);}
 return {evidence,feed:{ok:true,rows,attempts:[{offset:0,ok:true,status:200,rows:observations.length,error:null}]}};
}
export function replaySettlementFeed(evidence,day){
 if(evidence?.schema!=="ai-matchlab.isolated-settlement-feed.v1"||evidence.dayKey!==day||
  evidence.provider!=="flashscore"||evidence.requestedOffset!==0||evidence.url!==url||
  evidence.httpStatus!==200||typeof evidence.contentBase64!=="string"||
  typeof evidence.observedAt!=="string"||!Number.isFinite(Date.parse(evidence.observedAt))||
  dayOf(evidence.observedAt)!==day)fail("invalid_evidence");
 const bytes=Buffer.from(evidence.contentBase64,"base64");
 if(bytes.length!==evidence.bytes||bytes.length<11||bytes.length>32*1024*1024||
    bytes.toString("base64")!==evidence.contentBase64||sha(bytes)!==evidence.sha256)fail("digest_mismatch");
 const text=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
 // The ordinary parser overwrites duplicate wire keys. Reject that ambiguity
 // before replay, rather than letting an attacker or malformed feed hide it.
 for(const record of text.split("~")){
   const keys=new Set();
   for(const field of record.split("¬")){
     const i=field.indexOf("÷");if(i<=0)continue;
     const key=field.slice(0,i);
     if(keys.has(key))fail("duplicate_wire_key");
     keys.add(key);
   }
 }
 const observations=parseFlashscoreFeed(text);
 if(!observations.length)fail("empty_observations");
 return observations;
}
export function verifySettlementFeedSource(payload,observations,day){
 const source=payload.sources?.find(x=>x.provider==="flashscore");
 if(!source)return {required:false,verified:false};
 // Canonical fallback is not a raw-feed observation. Do not pretend that
 // a missing feed match verifies the canonical fallback.
 if(payload.source==="canonical_flashscore_terminal_final")return {required:false,verified:false};
 const matches=observations.filter(row=>row.matchId===source.providerMatchId);
 if(!matches.length)fail("native_observation_missing");
 for(const row of matches){
  if(row.finished!==true||row.playedFinal!==true||row.nonPlayedTerminal!==false||
     row.scoreHome!==payload.scoreHome||row.scoreAway!==payload.scoreAway||
     row.kickoffUtc!==source.kickoffUtc||dayOf(row.kickoffUtc)!==day||
     row.home!==source.home||row.away!==source.away)fail("native_observation_conflict");
 }
 return {required:true,verified:true,observationCount:matches.length};
}
