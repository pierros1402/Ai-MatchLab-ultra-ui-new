import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { digest, verifyCheckpoint, planResume } from "./daily-resume-contract.mjs";
import { archiveStage, verifyArchive, stageArchive } from "./daily-resume-artifact-store.mjs";

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aiml-store-test-"));
  const data = path.join(root, "data"), store = path.join(root, "store");
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, "input"), "alpha");
  fs.writeFileSync(path.join(data, "result"), "bravo");
  const binding = { root: data, dayKey: "2026-11-23", producerCommit: "a".repeat(40), contractSha256: digest("contract") };
  const stage = { id: "calculate", dependsOn: [], inputs: ["input"], outputs: ["result"] };
  return { root, data, store, binding, stage };
}
function exercise(fn) {
  const f = setup(); try { fn(f); } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
}
test("persist, verify and materialize checkpoint to isolated staging", () => exercise(f => {
  const a = archiveStage(f.stage, f.binding, {}, f.store);
  assert.equal(a.reusedExistingArchive, false);
  assert.equal(verifyArchive(f.stage, f.binding, {}, f.store, a.checkpoint.evidenceSha256).ok, true);
  const staged = stageArchive(f.stage, f.binding, {}, f.store, a.checkpoint.evidenceSha256, f.root);
  assert.equal(fs.readFileSync(path.join(staged.staging, "result"), "utf8"), "bravo");
  assert.equal(fs.readFileSync(path.join(f.data, "result"), "utf8"), "bravo");
}));
test("repeat archive is idempotent", () => exercise(f => {
  archiveStage(f.stage, f.binding, {}, f.store);
  assert.equal(archiveStage(f.stage, f.binding, {}, f.store).reusedExistingArchive, true);
}));
test("missing checkpoint rejected", () => exercise(f => {
  assert.equal(verifyArchive(f.stage, f.binding, {}, f.store, "f".repeat(64)).ok, false);
}));
test("tampered archive output rejected before materialization", () => exercise(f => {
  const a = archiveStage(f.stage, f.binding, {}, f.store);
  fs.writeFileSync(path.join(a.folder, "outputs", "result"), "bad");
  assert.equal(verifyArchive(f.stage, f.binding, {}, f.store, a.checkpoint.evidenceSha256).ok, false);
  assert.throws(() => stageArchive(f.stage, f.binding, {}, f.store, a.checkpoint.evidenceSha256, f.root),
    /resume_archive_not_verified/);
}));
test("changed input rejected", () => exercise(f => {
  const a = archiveStage(f.stage, f.binding, {}, f.store);
  fs.writeFileSync(path.join(f.data, "input"), "changed");
  assert.equal(verifyArchive(f.stage, f.binding, {}, f.store, a.checkpoint.evidenceSha256).ok, false);
}));
test("changed producer SHA rejected", () => exercise(f => {
  const a = archiveStage(f.stage, f.binding, {}, f.store);
  f.binding.producerCommit = "b".repeat(40);
  assert.equal(verifyArchive(f.stage, f.binding, {}, f.store, a.checkpoint.evidenceSha256).ok, false);
}));
test("changed contract rejected", () => exercise(f => {
  const a = archiveStage(f.stage, f.binding, {}, f.store);
  f.binding.contractSha256 = digest("new");
  assert.equal(verifyArchive(f.stage, f.binding, {}, f.store, a.checkpoint.evidenceSha256).ok, false);
}));
test("tampered manifest rejected", () => exercise(f => {
  const a = archiveStage(f.stage, f.binding, {}, f.store);
  const file = path.join(a.folder, "manifest.json");
  const doc = JSON.parse(fs.readFileSync(file));
  doc.outputs[0].bytes += 1;
  fs.writeFileSync(file, JSON.stringify(doc));
  assert.equal(verifyArchive(f.stage, f.binding, {}, f.store, a.checkpoint.evidenceSha256).ok, false);
}));
test("symlink archive output forbidden", () => exercise(f => {
  const a = archiveStage(f.stage, f.binding, {}, f.store);
  const file = path.join(a.folder, "outputs", "result");
  fs.unlinkSync(file);
  fs.symlinkSync(path.join(f.data, "result"), file);
  assert.equal(verifyArchive(f.stage, f.binding, {}, f.store, a.checkpoint.evidenceSha256).ok, false);
}));

test("lost runner output is recoverable from verified archive only into staging", () => exercise(f => {
  const a = archiveStage(f.stage, f.binding, {}, f.store);
  fs.unlinkSync(path.join(f.data, "result"));
  const staged = stageArchive(f.stage, f.binding, {}, f.store, a.checkpoint.evidenceSha256, f.root);
  assert.equal(fs.readFileSync(path.join(staged.staging, "result"), "utf8"), "bravo");
  assert.equal(fs.existsSync(path.join(f.data, "result")), false);
}));
test("interrupted archive is rejected and never staged", () => exercise(f => {
  const a = archiveStage(f.stage, f.binding, {}, f.store);
  fs.unlinkSync(path.join(a.folder, "manifest.json"));
  assert.equal(verifyArchive(f.stage, f.binding, {}, f.store, a.checkpoint.evidenceSha256).ok, false);
  assert.throws(() => stageArchive(f.stage, f.binding, {}, f.store, a.checkpoint.evidenceSha256, f.root),
    /resume_archive_not_verified/);
}));

test("source-free stage checkpoints verify, repeat and recover exact bytes", () => exercise(f => {
  f.stage.inputs = [];
  const a = archiveStage(f.stage, f.binding, {}, f.store);
  assert.equal(verifyArchive(f.stage, f.binding, {}, f.store, a.checkpoint.evidenceSha256).ok, true);
  assert.equal(archiveStage(f.stage, f.binding, {}, f.store).reusedExistingArchive, true);
  fs.unlinkSync(path.join(f.data, 'result'));
  const staged = stageArchive(f.stage, f.binding, {}, f.store, a.checkpoint.evidenceSha256, f.root);
  assert.equal(fs.readFileSync(path.join(staged.staging, 'result'), 'utf8'), 'bravo');
  assert.equal(fs.existsSync(path.join(f.data, 'result')), false);
  fs.writeFileSync(path.join(a.folder, 'outputs', 'result'), 'corrupt');
  assert.throws(() => stageArchive(f.stage, f.binding, {}, f.store, a.checkpoint.evidenceSha256, f.root), /resume_archive_not_verified/);
}));

test("output drift between verification and staging is rejected and staging is removed", t => exercise(f => {
  const a = archiveStage(f.stage, f.binding, {}, f.store);
  const output = path.join(a.folder, 'outputs', 'result');
  const original = fs.readFileSync;
  let reads = 0;
  t.mock.method(fs, 'readFileSync', function(file, ...args) {
    if (file === output && ++reads === 2) fs.writeFileSync(output, 'drift');
    return original.call(this, file, ...args);
  });
  assert.throws(() => stageArchive(f.stage, f.binding, {}, f.store, a.checkpoint.evidenceSha256, f.root), /resume_archive_output_changed/);
  assert.equal(fs.readdirSync(f.root).some(name => name.startsWith('aiml-resume-stage-')), false);
}));

test("archive restore rejects missing, extra and forged dependency identities", () => exercise(f => {
  f.stage.dependsOn = ["upstream"];
  const deps = {upstream:digest("verified upstream")};
  const a = archiveStage(f.stage,f.binding,deps,f.store);
  assert.equal(verifyArchive(f.stage,f.binding,deps,f.store,a.checkpoint.evidenceSha256).ok,true);
  for (const invalid of [{}, {...deps,extra:digest("extra")}, {wrong:deps.upstream}, {upstream:digest("changed")}, {upstream:undefined}]) {
    assert.equal(verifyArchive(f.stage,f.binding,invalid,f.store,a.checkpoint.evidenceSha256).ok,false);
    assert.throws(()=>stageArchive(f.stage,f.binding,invalid,f.store,a.checkpoint.evidenceSha256,f.root), /resume_archive_not_verified/);
  }
  const {evidenceSha256,...body} = a.checkpoint;
  body.dependencies = {wrong:deps.upstream};
  const forgedId = digest(Buffer.from(JSON.stringify(body),"utf8"));
  const forgedFolder = path.join(path.dirname(a.folder),forgedId);
  fs.renameSync(a.folder,forgedFolder);
  fs.writeFileSync(path.join(forgedFolder,"manifest.json"),JSON.stringify({...body,evidenceSha256:forgedId}));
  assert.equal(verifyArchive(f.stage,f.binding,{wrong:deps.upstream},f.store,forgedId).ok,false);
  assert.equal(fs.readdirSync(f.root).some(name=>name.startsWith("aiml-resume-stage-")),false);
}));

test("interrupted two-stage calculation resumes in a fresh workspace without repeating verified prefix", () => exercise(f => {
  const clean = path.join(f.root,"clean"), resumed = path.join(f.root,"resumed");
  fs.mkdirSync(clean); fs.mkdirSync(resumed);
  const a = {id:"calculate",dependsOn:[],inputs:["input"],outputs:["result"]};
  const b = {id:"finalize",dependsOn:["calculate"],inputs:["result"],outputs:["final"]};
  const counts = {calculate:0,finalize:0};
  const calculate = root => {
    counts.calculate++;
    fs.writeFileSync(path.join(root,"result"),digest(fs.readFileSync(path.join(root,"input"))));
  };
  const finalize = root => {
    counts.finalize++;
    fs.writeFileSync(path.join(root,"final"),JSON.stringify({result:fs.readFileSync(path.join(root,"result"),"utf8")}));
  };
  for (const root of [clean,f.data,resumed]) fs.writeFileSync(path.join(root,"input"),"alpha");
  calculate(clean); finalize(clean);
  calculate(f.data);
  const archived = archiveStage(a,f.binding,{},f.store);
  const deps = {calculate:archived.checkpoint.evidenceSha256};
  // Simulate interruption after partial suffix output and destruction of runner workspace.
  fs.writeFileSync(path.join(f.data,"final"),"partial");
  fs.rmSync(f.data,{recursive:true,force:true});
  const fresh = {...f.binding,root:resumed};
  const restored = stageArchive(a,fresh,{},f.store,archived.checkpoint.evidenceSha256,f.root);
  fs.copyFileSync(path.join(restored.staging,"result"),path.join(resumed,"result"),fs.constants.COPYFILE_EXCL);
  assert.equal(verifyCheckpoint(a,fresh,restored.checkpoint,{}).reusable,true);
  const plan = planResume([a,b],fresh,{calculate:restored.checkpoint});
  assert.equal(plan.resumeFrom,"finalize");
  assert.equal(plan.reusedStages,1);
  assert.equal(plan.publicationAuthorized,false);
  assert.deepEqual(plan.plan.map(x=>x.decision),["REUSE_VERIFIED","RUN"]);
  finalize(resumed);
  assert.deepEqual(counts,{calculate:2,finalize:2});
  for (const name of ["result","final"]) assert.deepEqual(fs.readFileSync(path.join(resumed,name)),fs.readFileSync(path.join(clean,name)));
  const suffix = archiveStage(b,fresh,deps,f.store);
  assert.equal(verifyArchive(b,fresh,deps,f.store,suffix.checkpoint.evidenceSha256).ok,true);
  const completed = planResume([a,b],fresh,{calculate:restored.checkpoint,finalize:suffix.checkpoint});
  assert.equal(completed.resumeFrom,null);
  assert.equal(completed.reusedStages,2);
  assert.equal(completed.publicationAuthorized,false);
}));
