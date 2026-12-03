import test from "node:test";
import assert from "node:assert/strict";
import {assertIntradayIsolationAdmission,runIntradaySnapshotRefresh} from "./run-intraday-snapshot-refresh.js";
test("normal intraday admission remains unchanged",()=>{
 assert.doesNotThrow(()=>assertIntradayIsolationAdmission({chunks:0,rebuildDetails:false}));
});
test("isolated request fails before acquisition or any nested writer",async()=>{
 for(const options of [
  {exactProviderConflictReport:{}},
  {exactProviderConflictReport:null},
  {exactProviderConflictReport:undefined},
  {exactProviderIsolation:{}},
  {exactProviderIsolation:undefined},
  Object.create({exactProviderConflictReport:{}})
 ]){
  assert.throws(()=>assertIntradayIsolationAdmission(options),/EXACT_PROVIDER_ISOLATION_SNAPSHOT_HOLD/);
  await assert.rejects(runIntradaySnapshotRefresh("2026-12-01",options),/EXACT_PROVIDER_ISOLATION_SNAPSHOT_HOLD/);
 }
});
