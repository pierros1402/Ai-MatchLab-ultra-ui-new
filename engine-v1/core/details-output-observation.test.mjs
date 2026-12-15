import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import {observeDetailsDirectory,compareDetailsOutputObservations} from "./details-output-observation.mjs";
const day="2026-12-12";
function temp(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"details-observation-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
const put=(dir,name,bytes)=>fs.writeFileSync(path.join(dir,name),bytes);
test("real exact bytes, deterministic order and all four delta classes",t=>{
  const dir=temp(t);
  put(dir,"z.json",'{"n":1}');
  put(dir,"a.json",'{"n":1}');
  put(dir,"b.json",'{"n":2}');
  put(dir,"ignored.txt","ignore");
  const before=observeDetailsDirectory(dir,day);
  assert.deepEqual(before.rows.map(r=>r.file),["a.json","b.json","z.json"]);
  assert.equal(before.rows[0].outputSha256,createHash("sha256").update('{"n":1}').digest("hex"));
  assert.equal(before.rows[0].bytes,7);
  assert.deepEqual(observeDetailsDirectory(dir,day),before);
  fs.unlinkSync(path.join(dir,"b.json"));
  put(dir,"a.json",'{"n":1}\n');
  put(dir,"c.json",'{}');
  const after=observeDetailsDirectory(dir,day);
  const delta=compareDetailsOutputObservations(before,after);
  assert.deepEqual(delta.added,["c.json"]);
  assert.deepEqual(delta.removed,["b.json"]);
  assert.deepEqual(delta.changed,["a.json"]);
  assert.deepEqual(delta.unchanged,["z.json"]);
  for(const record of [before,after,delta]) for(const key of ["inputCoverageVerified","skipAuthorized","publicationAuthorized"]) assert.equal(record[key],false);
});
test("invalid calendar days rejected",t=>{
  const dir=temp(t);
  for(const d of ["2026-02-30","2026-13-01","2026-1-01",null]) assert.throws(()=>observeDetailsDirectory(dir,d),/invalid_day/);
});
test("malformed JSON and non-object payload rejected",t=>{
  const dir=temp(t);
  put(dir,"a.json","{");
  assert.throws(()=>observeDetailsDirectory(dir,day),SyntaxError);
  for(const value of ["null","[]","1"]){
    put(dir,"a.json",value);
    assert.throws(()=>observeDetailsDirectory(dir,day),/invalid_detail/);
  }
});
test("nonregular JSON directory rejected",t=>{
  const dir=temp(t); fs.mkdirSync(path.join(dir,"a.json"));
  assert.throws(()=>observeDetailsDirectory(dir,day),/non_regular_detail/);
});
test("different observation day rejected",t=>{
  const dir=temp(t);
  assert.throws(()=>compareDetailsOutputObservations(observeDetailsDirectory(dir,day),observeDetailsDirectory(dir,"2026-12-13")),/day_scope_mismatch/);
});
test("duplicate and malformed inventory records rejected",t=>{
  const dir=temp(t);put(dir,"a.json","{}");
  const a=observeDetailsDirectory(dir,day), row=a.rows[0];
  assert.throws(()=>compareDetailsOutputObservations(a,{...a,rows:[row,row],outputCount:2}),/invalid_output_record/);
  assert.throws(()=>compareDetailsOutputObservations(a,{...a,outputCount:0}),/invalid_inventory/);
  for(const bad of [{file:"../a.json"},{file:"x\\a.json"},{bytes:-1},{bytes:1.2},{outputSha256:"bad"}]){
    assert.throws(()=>compareDetailsOutputObservations(a,{...a,rows:[{...row,...bad}]}),/invalid_output_record/);
  }
});
test("empty observation never authorizes reuse",t=>{
  const dir=temp(t);const a=observeDetailsDirectory(dir,day);
  assert.equal(a.outputCount,0);
  assert.deepEqual(compareDetailsOutputObservations(a,a).unchanged,[]);
  assert.equal(compareDetailsOutputObservations(a,a).skipAuthorized,false);
});
