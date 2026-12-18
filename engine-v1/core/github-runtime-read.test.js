import test from "node:test";
import assert from "node:assert/strict";
import { fetchRuntimeGithubRead, githubReadBudget } from "./github-runtime-read.js";

const repo="owner/repository", sha="a".repeat(40), other="b".repeat(40);
const api="https://api.github.com/repos/"+repo+"/";
const fake="qualification-only-token_123";
const allowed=[
  api+"git/commits/"+sha,api+"git/trees/"+sha,api+"commits/"+sha,
  api+"commits/feature%2Fbranch",api+"compare/"+sha+"..."+other+"?per_page=1"
];
const denied=[
  "https://raw.githubusercontent.com/"+repo+"/"+sha+"/data/file.json",
  "https://api.github.com.evil.invalid/repos/"+repo+"/git/commits/"+sha,
  "http://api.github.com/repos/"+repo+"/git/commits/"+sha,
  "https://api.github.com:444/repos/"+repo+"/git/commits/"+sha,
  "https://user@api.github.com/repos/"+repo+"/git/commits/"+sha,
  api+"git/commits/"+sha+"?unexpected=1",
  api+"git/trees/"+sha+"?recursive=1",
  api+"issues/1",api+"commits/%2e%2e",
  "https://api.github.com/repos/other/repository/git/commits/"+sha,
  "https://api.github.com/repos/"+repo+"-other/git/commits/"+sha
];
function mocked(status=200,headers={}){
  const calls=[],budgets=[];
  const fetchImpl=async(url,init)=>{calls.push({url,init});return new Response(null,{status,headers});};
  return {calls,budgets,opts:{repo,token:fake,fetchImpl,onBudget:b=>budgets.push(b)}};
}
for(const url of allowed){
  test("scoped read gets credential and cannot follow redirect: "+url,async()=>{
    const f=mocked();
    await fetchRuntimeGithubRead(url,{headers:{Authorization:"caller",accept:"application/json"},redirect:"follow"},f.opts);
    assert.equal(f.calls[0].init.headers.authorization,"Bearer "+fake);
    assert.equal(f.calls[0].init.headers.accept,"application/json");
    assert.equal(f.calls[0].init.redirect,"error");
    assert.equal(f.budgets[0].authenticated,true);
  });
}
for(const url of denied){
  test("no credential forwarded to "+url,async()=>{
    const f=mocked();
    await fetchRuntimeGithubRead(url,{headers:{AUTHORIZATION:"caller",Cookie:"caller", "Proxy-Authorization":"caller"}},f.opts);
    assert.equal(f.calls[0].init.headers.authorization,undefined);
    assert.equal(f.calls[0].init.headers.cookie,undefined);
    assert.equal(f.calls[0].init.headers["proxy-authorization"],undefined);
    assert.equal(f.budgets.length,0);
  });
}
test("a write method receives no read credential",async()=>{
  const f=mocked();
  await fetchRuntimeGithubRead(allowed[0],{method:"POST"},f.opts);
  assert.equal(f.calls[0].init.headers.authorization,undefined);
  assert.equal(f.budgets.length,0);
});
test("no secret configured preserves anonymous read and records budget",async()=>{
  const f=mocked(200,{"x-ratelimit-limit":"60","x-ratelimit-remaining":"19","x-ratelimit-used":"41","x-ratelimit-reset":"1797600000"});
  await fetchRuntimeGithubRead(allowed[0],{}, {...f.opts,token:""});
  assert.equal(f.calls[0].init.headers.authorization,undefined);
  assert.deepEqual(f.budgets,[{authenticated:false,status:200,limit:60,remaining:19,used:41,resetEpochSeconds:1797600000,retryAfterSeconds:null}]);
});
for(const status of [403,429]){
  test("limited read has exactly one attempt and safe telemetry: "+status,async()=>{
    const f=mocked(status,{"retry-after":"60","x-ratelimit-remaining":"0","x-ratelimit-limit":"5000"});
    const response=await fetchRuntimeGithubRead(allowed[0],{},f.opts);
    assert.equal(response.status,status);
    assert.equal(f.calls.length,1);
    assert.equal(f.budgets[0].remaining,0);
    assert.equal(f.budgets[0].retryAfterSeconds,60);
    assert.doesNotMatch(JSON.stringify(f.budgets),/qualification-only-token/);
  });
}
test("malformed budget headers cannot leak arbitrary strings",()=>{
  const r=new Response(null,{headers:{"x-ratelimit-limit":fake,"x-ratelimit-reset":"9999999999999999","retry-after":"Wed, 21 Oct 2015 07:28:00 GMT"}});
  assert.deepEqual(githubReadBudget(r,true),{authenticated:true,status:200,limit:null,remaining:null,used:null,resetEpochSeconds:null,retryAfterSeconds:null});
});
test("invalid configured credential fails before any fetch",async()=>{
  const f=mocked();
  await assert.rejects(fetchRuntimeGithubRead(allowed[0],{}, {...f.opts,token:"bad\nvalue"}),/github_runtime_read_token_invalid/);
  assert.equal(f.calls.length,0);
});
test("authenticated transport errors never expose credential",async()=>{
  const f=mocked();
  await assert.rejects(fetchRuntimeGithubRead(allowed[0],{}, {...f.opts,fetchImpl:async()=>{throw Error(fake)}}),
    error=>error.message==="github_runtime_authenticated_read_transport"&&!String(error).includes(fake));
});
test("actual Engine admission and ancestry use scoped token, budget and no redirects",async t=>{
  const original=globalThis.fetch, saved=process.env.SNAPSHOT_SYNC_GITHUB_READ_TOKEN;
  process.env.SNAPSHOT_SYNC_GITHUB_READ_TOKEN=fake;
  t.after(()=>{globalThis.fetch=original;if(saved===undefined)delete process.env.SNAPSHOT_SYNC_GITHUB_READ_TOKEN;else process.env.SNAPSHOT_SYNC_GITHUB_READ_TOKEN=saved});
  const engine=await import("../jobs/sync-deploy-snapshot-from-github.js");
  const actualRepo=process.env.SNAPSHOT_SYNC_REPO||"pierros1402/Ai-MatchLab-ultra-ui-new";
  const prefix="https://api.github.com/repos/"+actualRepo+"/";
  const root="c".repeat(40),data="d".repeat(40);
  const responses=[
    [prefix+"git/commits/"+sha,{sha,tree:{sha:root}}],
    [prefix+"git/trees/"+root,{sha:root,truncated:false,tree:[{path:"data",mode:"040000",type:"tree",sha:data}]}],
    [prefix+"git/trees/"+data,{sha:data,truncated:false,tree:[]}],
    [prefix+"commits/"+other,{sha:other}],
    [prefix+"compare/"+sha+"..."+other+"?per_page=1",{status:"ahead"}]
  ];
  let count=0;
  globalThis.fetch=async(url,init)=>{
    assert.equal(url,responses[count][0]);assert.equal(init.headers.authorization,"Bearer "+fake);assert.equal(init.redirect,"error");
    return Response.json(responses[count++][1],{headers:{"x-ratelimit-limit":"5000","x-ratelimit-remaining":"4900"}});
  };
  assert.equal((await engine.assertRuntimeOccurrencePublicationAdmission(actualRepo,sha)).ok,true);
  assert.equal((await engine.fetchPublicationAncestry(actualRepo,sha,other)).status,"ahead");
  assert.equal(count,5);
});
