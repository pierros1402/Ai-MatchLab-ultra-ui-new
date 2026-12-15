// Candidate-only lexical graph reconstruction. No runtime or publication authority.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
const [rootArg, sourceCommit, outArg]=process.argv.slice(2);
assert(rootArg && outArg && /^[a-f0-9]{40}$/.test(sourceCommit));
const root=fs.realpathSync(rootArg), out=path.resolve(outArg);
assert(out!==root && !out.startsWith(root+path.sep),'evidence must be outside candidate');
assert.equal(execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),sourceCommit);
assert.equal(execFileSync('git',['-C',root,'status','--porcelain','--untracked-files=all'],{encoding:'utf8'}).trim(),'','candidate must be a clean committed source tree');
const core='engine-v1/core/';
const censusPath=core+'daily-resume-real-producer-census.json';
const graphPath=core+'daily-resume-static-import-graph.json';
const testPath=core+'daily-resume-static-import-graph.test.mjs';
const approved=p=>/^[A-Za-z0-9._/-]+$/.test(p)&&!p.split('/').some(s=>!s||s==='.'||s==='..')&&(p.startsWith('engine-v1/')||['workers/_shared/leagues-coverage.js','workers/_shared/leagues-registry.js','workers/_shared/nonexistent-domestic-leagues.js'].includes(p));
const read=p=>{
  assert(approved(p),'unapproved path '+p);
  const target=path.join(root,p);
  assert.equal(fs.realpathSync(target),target,'symlink '+p);
  assert(fs.statSync(target).isFile());
  const bytes=fs.readFileSync(target);
  assert(bytes.equals(execFileSync('git',['-C',root,'show','HEAD:'+p],{maxBuffer:32*1024*1024})),'checkout drift '+p);
  return bytes;
};
const blob=b=>crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const census=JSON.parse(read(censusPath));
assert.equal(census.schema,'ai-matchlab.daily-producer-census.v1');
assert.equal(census.coverage,'selected_direct_calls_only');
for(const k of ['transitiveClosureVerified','artifactOwnershipVerified','resumeAuthorized','publicationAuthorized'])assert.equal(census[k],false);
const roots=census.sources.map(s=>s.path);
assert.equal(roots.length,7);
assert.equal(new Set(roots).size,roots.length);
assert.equal(roots[0],'engine-v1/jobs/run-daily-cycle.js');
const lines=read(roots[0]).toString('utf8').split(/\r?\n/);
const seen=new Set();
for(const call of census.calls){
  const matches=lines.flatMap((s,i)=>s.trim()===call.sourceLine?[i+1]:[]);
  assert.equal(matches.length,1,'producer call changed or ambiguous: '+call.sourceLine);
  assert(!seen.has(matches[0]),'duplicate call');
  seen.add(matches[0]);call.line=matches[0];
}
assert.equal(census.calls.length,14);
assert(census.calls.every((c,i,a)=>i===0||c.line>a[i-1].line),'producer order changed');
census.sourceCommit=sourceCommit;
for(const s of census.sources)s.blob=blob(read(s.path));
const nodes=new Map(), queue=[...roots];
while(queue.length){
  const p=queue.pop();if(nodes.has(p))continue;
  const bytes=read(p), edges=new Set();
  const pattern=/(?:\bfrom\s*|\bimport\s*|\brequire\s*\(\s*|\bimport\s*\(\s*)["'](\.[^"'\n]+)["']/g;
  for(const m of bytes.toString('utf8').matchAll(pattern))edges.add(path.posix.normalize(path.posix.join(path.posix.dirname(p),m[1])));
  const sorted=[...edges].sort();
  nodes.set(p,{path:p,blob:blob(bytes),edges:sorted});queue.push(...sorted);
}
const graph={schema:'ai-matchlab.daily-static-import-graph.v1',sourceCommit,coverage:'lexical_relative_imports_only',sourceClosureVerified:false,artifactOwnershipVerified:false,resumeAuthorized:false,publicationAuthorized:false,frontier:[],unresolved:[],roots,nodes:[...nodes.values()].sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)};
const verifierPath=core+'daily-resume-static-import-graph.mjs';
read(verifierPath);
const {verifyGraph}=await import(pathToFileURL(path.join(root,verifierPath)));
const result=verifyGraph(graph,read);
assert.equal(result.resumeAuthorized,false);assert.equal(result.publicationAuthorized,false);
const test=read(testPath).toString('utf8');
const pattern=/assert\.equal\(r\.nodes,\d+\);assert\.equal\(r\.edges,\d+\);/g;
assert.equal([...test.matchAll(pattern)].length,1,'test shape drift');
const updated=test.replace(pattern,'assert.equal(r.nodes,'+result.nodes+');assert.equal(r.edges,'+result.edges+');');
fs.mkdirSync(out,{recursive:true});
for(const [p,bytes] of [[censusPath,JSON.stringify(census,null,2)+'\n'],[graphPath,JSON.stringify(graph,null,2)+'\n'],[testPath,updated]]){
  const target=path.join(out,p);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes,{flag:'wx'});
}
const receipt={status:'LEXICAL_GRAPH_REBUILT_REVIEW_ONLY',sourceCommit,...result,producerCalls:census.calls.length,productionWrites:0};
fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(receipt));
