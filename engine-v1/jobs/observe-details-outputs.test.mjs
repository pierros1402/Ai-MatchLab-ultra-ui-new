import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
const cli=fileURLToPath(new URL("./observe-details-outputs.mjs",import.meta.url));
const run=(...args)=>spawnSync(process.execPath,[cli,...args],{encoding:"utf8",timeout:10000});
function setup(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"details-cli-"));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const dir=path.join(root,"details");fs.mkdirSync(dir);
 return {root,dir};
}
function pass(result){
 assert.equal(result.error,undefined);
 assert.equal(result.status,0,result.stderr);
 return JSON.parse(result.stdout);
}
function reject(result,reason){
 assert.equal(result.error,undefined);
 assert.equal(result.status,1);
 assert.equal(result.stdout,"");
 assert.match(result.stderr,reason);
}
test("capture and compare actual files through executable CLI",t=>{
 const {root,dir}=setup(t);
 const day="2026-12-12",file=path.join(dir,"a.json");
 fs.writeFileSync(file,"{}");
 const before=pass(run("capture",day,dir));
 assert.equal(before.schema,"ai-matchlab.details-output-observation.v1");
 assert.equal(before.outputCount,1);
 assert.equal(fs.readFileSync(file,"utf8"),"{}");
 fs.writeFileSync(file,'{"x":1}');
 const after=pass(run("capture",day,dir));
 const a=path.join(root,"before.json"),b=path.join(root,"after.json");
 fs.writeFileSync(a,JSON.stringify(before));fs.writeFileSync(b,JSON.stringify(after));
 const delta=pass(run("compare",a,b));
 assert.deepEqual(delta.changed,["a.json"]);
 assert.deepEqual(delta.added,[]);assert.deepEqual(delta.removed,[]);
 for(const record of [before,after,delta]) for(const key of ["inputCoverageVerified","skipAuthorized","publicationAuthorized"]) assert.equal(record[key],false);
 assert.equal(fs.readFileSync(file,"utf8"),'{"x":1}');
 assert.equal(fs.readFileSync(a,"utf8"),JSON.stringify(before));
 assert.equal(fs.readFileSync(b,"utf8"),JSON.stringify(after));
});
test("CLI rejects invalid scope, arguments and malformed evidence",t=>{
 const {root,dir}=setup(t);
 reject(run("capture","2026-02-30",dir),/invalid_day/);
 reject(run("unknown"),/usage/);
 const file=path.join(root,"bad.json");fs.writeFileSync(file,"{}");
 reject(run("compare",file,file),/observation_schema_mismatch/);
 reject(run("capture","2026-12-12",file),/non_regular_directory/);
 reject(run("compare",dir,dir),/non_regular_observation/);
});
