import test from "node:test";
import assert from "node:assert/strict";
import { fetchExactProviderEvidence } from "./exact-provider-transport-recovery.js";
const response = (status, body="proof") => ({status,ok:status>=200&&status<300,text:async()=>body,json:async()=>({body})});
function options(sequence, format="text") {
  let calls=0; const delays=[];
  return { delays, calls:()=>calls, config:{format,errorPrefix:"provider_http_",timeoutSignal:()=>undefined,
    delay:async ms=>{delays.push(ms)},fetchImpl:async()=>{const result=sequence[calls++];if(result instanceof Error)throw result;return result;}}};
}
test("temporary provider failures recover within three bounded attempts",async()=>{
 const p=options([new TypeError("network"),response(503),response(200)]);
 const result=await fetchExactProviderEvidence("https://example.invalid",p.config);
 assert.equal(result.body,"proof");assert.equal(p.calls(),3);
 assert.deepEqual(p.delays,[250,500]);
 assert.deepEqual(result.attempts.map(x=>x.outcome),["transport_error","http_error","received"]);
});
test("nonretryable failures and exhausted transport fail closed",async()=>{
 for(const [sequence,calls,reason] of [[[response(404)],1,/provider_http_404/],[[response(429),response(502),response(503)],3,/provider_http_503/],[[new TypeError("network"),new TypeError("network"),new TypeError("network")],3,/exact_provider_transport_exhausted/]]){
  const p=options(sequence);
  await assert.rejects(fetchExactProviderEvidence("https://example.invalid",p.config),reason);
  assert.equal(p.calls(),calls);
 }
});
test("received contradictory payload is returned exactly once for strict validator",async()=>{
 const p=options([response(200,"contradictory identity"),response(200,"matching identity")]);
 assert.equal((await fetchExactProviderEvidence("https://example.invalid",p.config)).body,"contradictory identity");
 assert.equal(p.calls(),1);
});
test("malformed evidence is not silently retried",async()=>{
 const p=options([{status:200,ok:true,json:async()=>{throw new SyntaxError("bad json")}},response(200)],"json");
 await assert.rejects(fetchExactProviderEvidence("https://example.invalid",p.config),/bad json/);
 assert.equal(p.calls(),1);
});
test("JSON evidence uses the same transport recovery contract",async()=>{
 const p=options([response(408),response(200,"summary")],"json");
 const result=await fetchExactProviderEvidence("https://example.invalid",p.config);
 assert.deepEqual(result.body,{body:"summary"});assert.equal(p.calls(),2);
});
