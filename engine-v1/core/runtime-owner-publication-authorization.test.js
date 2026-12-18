import test from "node:test";
import assert from "node:assert/strict";
import {assertOwnerRuntimePublicationAuthorization as authorize} from "./runtime-owner-publication-authorization.js";

const repo="owner/repository",ref="a".repeat(40),mainRef="b".repeat(40),other="c".repeat(40);
const api="https://api.github.com/repos/"+repo;
const ahead={status:"ahead",above:0,ahead_by:2,behind_by:0,base_commit:{sha:ref},merge_base_commit:{sha:ref}};
function fixture(head={sha:mainRef},proof=ahead){
  const calls=[];
  const fetchImpl=async url=>{
    calls.push(url);
    const v=calls.length===1?head:proof;
    assert.equal(url,calls.length===1?api+"/commits/main":api+"/compare/"+ref+"..."+mainRef+"?per_page=1");
    return v instanceof Response?v:Response.json(v);
  };
  return {calls,run:()=>authorize({repo,ref,ownerRepo:repo,fetchImpl})};
}
test("owner main head passes without compare",async()=>{
  const f=fixture({sha:ref});
  assert.deepEqual(await f.run(),{ok:true,ref,mainRef:ref,relation:"EXACT_MAIN_HEAD"});
  assert.equal(f.calls.length,1);
});
test("exact immutable main ancestry passes",async()=>{
  const f=fixture();
  assert.deepEqual(await f.run(),{ok:true,ref,mainRef,relation:"MAIN_ANCESTOR"});
  assert.equal(f.calls.length,2);
});
for(const [name,proof] of [
  ["diverged",{...ahead,status:"diverged",behind_by:1}],
  ["draft ahead of main",{...ahead,status:"behind",ahead_by:0,behind_by:1}],
  ["different identical",{...ahead,status:"identical",ahead_by:0}],
  ["nonzero behind",{...ahead,behind_by:1}],
  ["zero ahead",{...ahead,ahead_by:0}],
  ["fractional ahead",{...ahead,ahead_by:0.5}],
  ["wrong base",{...ahead,base_commit:{sha:other}}],
  ["wrong merge base",{...ahead,merge_base_commit:{sha:other}}],
  ["missing proof",{}],
  ["unavailable proof",new Response(null,{status:429})]
]){
  test("holds "+name,async()=>{
    const f=fixture(undefined,proof);
    await assert.rejects(f.run(),/RUNTIME_OWNER_PUBLICATION_HOLD/);
    assert.equal(f.calls.length,2);
  });
}
for(const head of [{sha:"main"},{},new Response(null,{status:404}),new Response("not JSON")]){
  test("unproven main head holds",async()=>{
    const f=fixture(head);
    await assert.rejects(f.run(),/RUNTIME_OWNER_PUBLICATION_HOLD/);
    assert.equal(f.calls.length,1);
  });
}
test("foreign repo and symbolic candidate never fetch",async()=>{
  for(const [r,s] of [["different/repo",ref],[repo,"main"],["owner/..",ref]]){
    await assert.rejects(authorize({repo:r,ref:s,ownerRepo:repo,fetchImpl:()=>assert.fail("network")}),/repository_or_ref_not_authorized/);
  }
});
test("transport failure cannot become authorization",async()=>{
  await assert.rejects(authorize({repo,ref,ownerRepo:repo,fetchImpl:async()=>{throw Error("offline")}}),/main_head_transport/);
});
test("all three actual writers hold clean off-main candidate before artifacts",async t=>{
  const {syncDeploySnapshotFromGithub,syncValueComparisonFromGithub}=await import("../jobs/sync-deploy-snapshot-from-github.js");
  const {syncPlanCShadowFromGithub}=await import("../jobs/sync-plan-c-shadow-from-github.js");
  const saved=globalThis.fetch;
  t.after(()=>{globalThis.fetch=saved});
  const actualRepo=process.env.SNAPSHOT_SYNC_REPO||"pierros1402/Ai-MatchLab-ultra-ui-new";
  const prefix="https://api.github.com/repos/"+actualRepo;
  const root="d".repeat(40),data="e".repeat(40);
  const responses=[
    [prefix+"/git/commits/"+ref,{sha:ref,tree:{sha:root}}],
    [prefix+"/git/trees/"+root,{sha:root,truncated:false,tree:[{path:"data",type:"tree",mode:"040000",sha:data}]}],
    [prefix+"/git/trees/"+data,{sha:data,truncated:false,tree:[]}],
    [prefix+"/commits/main",{sha:mainRef}],
    [prefix+"/compare/"+ref+"..."+mainRef+"?per_page=1",{...ahead,status:"diverged",behind_by:1}]
  ];
  for(const writer of [syncDeploySnapshotFromGithub,syncValueComparisonFromGithub,syncPlanCShadowFromGithub]){
    let count=0;
    globalThis.fetch=async(url,init)=>{
      assert.equal(url,responses[count][0]);
      if(count>=3)assert.equal(init.cache,"no-store");
      return Response.json(responses[count++][1]);
    };
    await assert.rejects(writer("2099-12-18",{repo:actualRepo,ref}),/RUNTIME_OWNER_PUBLICATION_HOLD:not_proven_main_ancestor/);
    assert.equal(count,5);
  }
});
