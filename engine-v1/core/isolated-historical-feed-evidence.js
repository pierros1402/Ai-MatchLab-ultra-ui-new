import {createHash} from "node:crypto";
import {parseFlashscoreFeed} from "../odds/flashscore-fixtures-source.js";

const fail=reason=>{throw Error("isolated_historical_feed:"+reason);};
const sha=b=>createHash("sha256").update(b).digest("hex");
const dayOf=value=>new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Athens",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(value));
const validDay=x=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/u.test(x)&&Number.isFinite(Date.parse(x+"T00:00:00Z"))&&new Date(x+"T00:00:00Z").toISOString().slice(0,10)===x;
const validTime=x=>typeof x==="string"&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
const offsetFor=(day,observed)=>Math.round((Date.parse(day+"T00:00:00Z")-Date.parse(dayOf(observed)+"T00:00:00Z"))/86400000);
const urlFor=offset=>"https://2.flashscore.ninja/2/x/feed/f_1_"+offset+"_3_en_1";
const authority=()=>({productionWrite:false,publication:false,settlement:false});
function checkOffset(day,observed){
 if(!validDay(day)||!validTime(observed))fail("invalid_clock");
 const offset=offsetFor(day,observed);
 // Deliberately limited diagnostic scope: yesterday only, no historical backdating.
 if(offset!==-1)fail("unsupported_historical_offset");
 return offset;
}
export function replayHistoricalFeed(evidence,day){
 if(evidence?.schema!=="ai-matchlab.isolated-historical-feed.v1"||evidence.dayKey!==day||
  evidence.provider!=="flashscore"||evidence.observationKind!=="retrospective_provider_response"||
  evidence.httpStatus!==200||!validTime(evidence.requestStartedAt)||!validTime(evidence.observedAt)||
  Date.parse(evidence.requestStartedAt)>Date.parse(evidence.observedAt)||
  Date.parse(evidence.observedAt)-Date.parse(evidence.requestStartedAt)>60000||
  JSON.stringify(evidence.authority)!==JSON.stringify(authority()))fail("invalid_evidence");
 const offset=checkOffset(day,evidence.observedAt);
 if(checkOffset(day,evidence.requestStartedAt)!==offset||evidence.requestedOffset!==offset||evidence.url!==urlFor(offset))fail("offset_binding");
 if(typeof evidence.contentBase64!=="string"||evidence.contentBase64.length>Math.ceil(32*1024*1024/3)*4)fail("invalid_content");
 const bytes=Buffer.from(evidence.contentBase64,"base64");
 if(bytes.length!==evidence.bytes||bytes.length<11||bytes.length>32*1024*1024||bytes.toString("base64")!==evidence.contentBase64||sha(bytes)!==evidence.sha256)fail("digest_mismatch");
 const text=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
 for(const record of text.split("~")){
  const keys=new Set();
  for(const field of record.split("¬")){
   const i=field.indexOf("÷");if(i<=0)continue;
   const key=field.slice(0,i);if(keys.has(key))fail("duplicate_wire_key");keys.add(key);
  }
 }
 const observations=parseFlashscoreFeed(text);
 const dayRows=observations.filter(row=>row.kickoffUtc&&dayOf(row.kickoffUtc)===day);
 if(!dayRows.length)fail("no_target_day_observations");
 return {observations,dayRows};
}
export async function captureHistoricalFeed({day,fetchImpl=fetch,now=()=>new Date()}={}){
 const requestStartedAt=now().toISOString(),offset=checkOffset(day,requestStartedAt),url=urlFor(offset);
 const response=await fetchImpl(url,{redirect:"error",signal:AbortSignal.timeout(15000),headers:{"x-fsign":"SW9D1eZo","user-agent":"Mozilla/5.0","referer":"https://www.flashscore.com/"}});
 if(!response.ok||response.status!==200)fail("http_failure");
 const bytes=Buffer.from(await response.arrayBuffer()),observedAt=now().toISOString();
 const evidence={schema:"ai-matchlab.isolated-historical-feed.v1",dayKey:day,provider:"flashscore",observationKind:"retrospective_provider_response",
  requestedOffset:offset,url,httpStatus:200,requestStartedAt,observedAt,bytes:bytes.length,sha256:sha(bytes),contentBase64:bytes.toString("base64"),authority:authority()};
 replayHistoricalFeed(evidence,day);
 return evidence;
}
