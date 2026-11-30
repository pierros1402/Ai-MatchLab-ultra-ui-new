// Git ancestry is read-only and bounded. No claims of raw provider custody.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {qualifyPersistedFlashscoreLineage} from '../core/replay-flashscore-lineage.mjs';
const root=process.env.RUNNER_TEMP,head=process.env.GITHUB_SHA,base=process.env.SOURCE_TRUTH_COMMIT;
if(!root||![head,base].every(x=>/^[a-f0-9]{40}$/.test(x||'')))throw Error('CI binding');
const repo=process.env.GITHUB_REPOSITORY;
if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo||''))throw Error('repository binding');
const api=(endpoint)=>JSON.parse(execFileSync('gh',['api','--method','GET',endpoint],{maxBuffer:32*1024*1024,timeout:30000}).toString('utf8'));
const sha=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
const gitBlob=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const cache=new Map();
function readVersion(commit,file){
 const k=commit+'|'+file;
 if(cache.has(k))return cache.get(k);
 const result=api('repos/'+repo+'/contents/'+file+'?ref='+commit);
 if(result.path!==file||result.type!=='file'||result.encoding!=='base64'||!sha(result.sha))throw Error('contents binding');
 const bytes=Buffer.from(result.content,'base64');
 if(bytes.length!==result.size||gitBlob(bytes)!==result.sha)throw Error('git blob mismatch');
 const version={bytes,blob:result.sha};cache.set(k,version);return version;
}
// Enumerate a bounded, exact first-parent chain of commit objects, not all refs
// or all historical blobs. A missing ancestor is a HOLD, never a partial pass.
let chain=null;
function firstParentChain(){
 if(chain)return chain;
 const reverse=[];let cursor=head;
 for(let i=0;i<512;i++){
  if(cursor===base){chain=[base,...reverse.reverse()];return chain;}
  const c=api('repos/'+repo+'/git/commits/'+cursor);
  if(c.sha!==cursor||!sha(c.parents?.[0]?.sha))throw Error('first-parent ancestry unavailable');
  reverse.push(cursor);cursor=c.parents[0].sha;
 }
 throw Error('bounded ancestry exceeded');
}
const digest=b=>createHash('sha256').update(b).digest('hex');
const coverageBytes=fs.readFileSync(path.join(root,'replay-reconciliation-coverage.json'));
const coverage=JSON.parse(coverageBytes);
if(coverage.producerCommit!==head||coverage.publicationAuthorized!==false)throw Error('coverage binding');
const reports=[];
for(const f of coverage.files.filter(f=>f.envelopeQualification.reason==='flashscore_intermediate_lineage_required')){
 const out={path:f.path,persistedLineageVerified:false,publicationAuthorized:false};
 try{
  const prefix='data/canonical-fixtures/'+coverage.dayKey+'/';
  if(!f.path.startsWith(prefix)||!/^[-a-z0-9._]+\.json$/.test(f.path.slice(prefix.length)))throw Error('unsafe path');
  const ancestry=firstParentChain();
  const saved=fs.readFileSync(path.join(root,path.basename(f.path))),current=fs.readFileSync(f.path);
  if(digest(saved)!==f.savedSha256||digest(current)!==f.currentSha256)throw Error('endpoint hash mismatch');
  const versions=[],bindings=[];
  for(const commit of ancestry){
   const {bytes,blob}=readVersion(commit,f.path);
   if(versions.at(-1)?.equals(bytes))continue;
   versions.push(bytes);bindings.push({commit,blob,sha256:digest(bytes),bytesBase64:bytes.toString('base64')});
   if(versions.length>256)throw Error('history version bound');
  }
  const decision=qualifyPersistedFlashscoreLineage({saved,current,versions,dayKey:coverage.dayKey,leagueSlug:f.path.slice(prefix.length,-5),qualifiedRows:f.rows.filter(r=>r.boundedTruthQualified&&r.provider==='flashscore').map(r=>r.canonicalId)});
  reports.push({...out,...decision,bindings});
 }catch(e){reports.push({...out,reason:e.message});}
}
const result={schema:'ai-matchlab.replay-flashscore-persisted-lineage.v1',producerCommit:head,sourceTruthCommit:base,coverageSha256:digest(coverageBytes),reports,publicationAuthorized:false,fullCurrentTruthQualified:false};
fs.writeFileSync(path.join(root,'flashscore-persisted-lineage.json'),JSON.stringify(result));
console.log(JSON.stringify({candidates:reports.length,persistedLineageVerified:reports.filter(r=>r.persistedLineageVerified).length,holds:reports.filter(r=>!r.persistedLineageVerified).map(r=>({path:r.path,reason:r.reason}))}));
