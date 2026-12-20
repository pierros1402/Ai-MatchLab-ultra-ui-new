import test from "node:test";
import assert from "node:assert/strict";
import { assertOccurrenceRuntimePublicationAdmission as admit } from "./occurrence-runtime-publication-admission.js";

const repo = "owner/repository";
const ref = "1".repeat(40);
const rootSha = "2".repeat(40);
const dataSha = "3".repeat(40);
const blobSha = "4".repeat(40);
const base = "https://api.github.com/repos/" + repo;
const paths = [base + "/git/commits/" + ref, base + "/git/trees/" + rootSha, base + "/git/trees/" + dataSha];
const entry = (path, type = "blob", mode = "100644", sha = blobSha) => ({path, type, mode, sha});

function fixture(mutate = () => {}) {
  const values = [
    {sha: ref, tree: {sha: rootSha}},
    {sha: rootSha, truncated: false, tree: [entry("data", "tree", "040000", dataSha)]},
    {sha: dataSha, truncated: false, tree: [entry("deploy-snapshots", "tree", "040000")]}
  ];
  mutate(values);
  const calls = [];
  const fetchImpl = async url => {
    const idx = calls.length;
    calls.push(url);
    assert.equal(url, paths[idx]);
    return values[idx] instanceof Response ? values[idx] : Response.json(values[idx]);
  };
  return {calls, run: () => admit({repo, ref, fetchImpl})};
}

test("complete immutable clean tree admits the exact candidate", async () => {
  const f = fixture();
  assert.deepEqual(await f.run(), {ok:true, ref, rootTree:rootSha, dataTree:dataSha});
  assert.deepEqual(f.calls, paths);
});

for (const name of ["fixture-occurrence-admission-lease.json", "fixture-occurrence-supersessions.json",
  "fixture-occurrence-supersessions.json.private-activation-tmp"]) {
  for (const [type,mode] of [["blob","100644"],["blob","120000"],["tree","040000"]]) {
    test("private path holds even as " + type + "/" + mode + ": " + name, async () => {
      const f = fixture(v => v[2].tree.push(entry(name,type,mode)));
      await assert.rejects(f.run(), /OCCURRENCE_RUNTIME_PUBLICATION_HOLD:private_material/);
      assert.deepEqual(f.calls, paths);
    });
  }
}

for (const [name,mutate,calls] of [
  ["commit 404",v=>v[0]=new Response(null,{status:404}),1],
  ["rate limit",v=>v[0]=new Response(null,{status:429}),1],
  ["bad JSON",v=>v[0]=new Response("<not-json>"),1],
  ["wrong commit",v=>v[0].sha=blobSha,1],
  ["missing root SHA",v=>delete v[0].tree,1],
  ["wrong root tree",v=>v[1].sha=blobSha,2],
  ["truncated root",v=>v[1].truncated=true,2],
  ["missing data tree",v=>v[1].tree=[],2],
  ["data symlink",v=>v[1].tree=[entry("data","blob","120000")],2],
  ["duplicate data",v=>v[1].tree.push(v[1].tree[0]),2],
  ["wrong data tree",v=>v[2].sha=blobSha,3],
  ["truncated data",v=>v[2].truncated=true,3],
  ["unreported truncation state",v=>delete v[2].truncated,3],
  ["invalid child list",v=>v[2].tree=null,3],
  ["invalid child path",v=>v[2].tree.push(entry("foo/bar")),3],
  ["data tree unavailable",v=>v[2]=new Response(null,{status:503}),3]
]) {
  test("fails closed: " + name, async () => {
    const f=fixture(mutate);
    await assert.rejects(f.run(), /OCCURRENCE_RUNTIME_PUBLICATION_HOLD/);
    assert.equal(f.calls.length,calls);
  });
}

test("invalid inputs do not start a network request", async () => {
  for (const [r,s] of [["owner/repository","main"],["owner/..",ref],["https://evil.invalid/x",ref]]) {
    await assert.rejects(admit({repo:r,ref:s,fetchImpl:()=>assert.fail("network")}), /invalid_input/);
  }
});

test("transport failure cannot become absence proof", async () => {
  await assert.rejects(admit({repo,ref,fetchImpl:async()=>{throw Error("offline")}}), /commit_transport/);
});

// Actual child-process entry functions, not just the pure guard, must reject
// an unproven commit before reading raw payloads or creating a staging tree.
test("three runtime writer entry points hold before artifact access", async t => {
  const {syncDeploySnapshotFromGithub,syncValueComparisonFromGithub}=await import("../jobs/sync-deploy-snapshot-from-github.js");
  const {syncPlanCShadowFromGithub}=await import("../jobs/sync-plan-c-shadow-from-github.js");
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original});
  for (const writer of [syncDeploySnapshotFromGithub,syncValueComparisonFromGithub,syncPlanCShadowFromGithub]) {
    const calls=[];
    globalThis.fetch=async url=>{
      calls.push(String(url));
      assert.equal(String(url),paths[0]);
      return new Response(null,{status:404});
    };
    await assert.rejects(writer("2099-12-18",{repo,ref}),/OCCURRENCE_RUNTIME_PUBLICATION_HOLD:commit_http_404/);
    assert.deepEqual(calls,[paths[0]]);
  }
});
