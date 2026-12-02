import test from "node:test";
import assert from "node:assert/strict";
import {assertCompletedIsolatedTruth,assertCandidatePaths} from "./run-isolated-truth-candidate.js";
const day="2026-12-01";
const valid=()=>({dayKey:day,ok:false,failedLeagueCount:0,errors:[{error:"EXACT_PROVIDER_ISOLATION_DOWNSTREAM_HOLD"}],
  flashscoreFinalRefresh:{attempted:true,ok:true},isolation:{ok:true,status:"PROTECTED_CANONICAL_ROWS_PRESERVED"},
  canonicalRuntimeSync:{ok:true,skipped:false,preflight:{status:"RUNTIME_ISOLATION_BATCH_COMMITTED",authority:{runtimeWrite:true,publication:false}}}});
test("only complete isolated canonical/runtime result admits candidate",()=>{
  assert.equal(assertCompletedIsolatedTruth(valid(),day),true);
  for(const mutate of [
    x=>x.errors.push({error:"provider failure"}),
    x=>x.failedLeagueCount=1,x=>x.flashscoreFinalRefresh.ok=false,
    x=>x.canonicalRuntimeSync.skipped=true,x=>x.canonicalRuntimeSync.preflight.status="PREVIEW",
    x=>x.isolation.ok=false,x=>x.canonicalRuntimeSync.preflight.authority.publication=true,
    x=>x.dayKey="2026-12-02",x=>x.errors=[]]){
    const x=valid();mutate(x);assert.throws(()=>assertCompletedIsolatedTruth(x,day),/refresh_not_complete/);
  }
});
test("candidate writes are restricted to day truth and runtime",()=>{
  assert.doesNotThrow(()=>assertCandidatePaths(["data/canonical-fixtures/"+day+"/eng.1.json","data/fixtures.json"],day));
  for(const file of ["data/deploy-snapshots/"+day+"/fixtures.json","data/final-results/"+day+"/a.json",
    "data/canonical-fixtures/2026-12-02/eng.1.json","data/canonical-fixtures/"+day+"/../a.json","engine-v1/index.js"])
    assert.throws(()=>assertCandidatePaths([file],day),/unexpected_write/);
});
