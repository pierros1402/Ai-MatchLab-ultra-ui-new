// Git ancestry is read-only and bounded. No claims of raw provider custody.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {qualifyPersistedFlashscoreLineage} from '../core/replay-flashscore-lineage.mjs';
const root=process.env.RUNNER_TEMP,head=process.env.GITHUB_SHA,base=process.env.SOURCE_TRUTH_COMMIT;
if(!root||![head,base].every(x=>/^[a-f0-9]{40}$/.test(x||'')))throw Error('CI binding');
const git=(args)=>execFileSync('git',args,{maxBuffer:32*1024*1024,timeout:60000});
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
  git(['merge-base','--is-ancestor',base,head]);
  const saved=fs.readFileSync(path.join(root,path.basename(f.path))),current=fs.readFileSync(f.path);
  if(digest(saved)!==f.savedSha256||digest(current)!==f.currentSha256)throw Error('endpoint hash mismatch');
  const commits=git(['log','--first-parent','--format=%H','--reverse',base+'..'+head,'--',f.path]).toString().trim().split(/\s+/).filter(Boolean);
  if(commits.length>255||commits.some(c=>!/^[a-f0-9]{40}$/.test(c)))throw Error('history bound');
  const versions=[],bindings=[];
  for(const commit of [base,...commits]){
   const bytes=git(['show',commit+':'+f.path]);
   if(versions.at(-1)?.equals(bytes))continue;
   versions.push(bytes);bindings.push({commit,sha256:digest(bytes),bytesBase64:bytes.toString('base64')});
  }
  const decision=qualifyPersistedFlashscoreLineage({saved,current,versions,dayKey:coverage.dayKey,leagueSlug:f.path.slice(prefix.length,-5),qualifiedRows:f.rows.filter(r=>r.boundedTruthQualified&&r.provider==='flashscore').map(r=>r.canonicalId)});
  reports.push({...out,...decision,bindings});
 }catch(e){reports.push({...out,reason:e.message});}
}
const result={schema:'ai-matchlab.replay-flashscore-persisted-lineage.v1',producerCommit:head,sourceTruthCommit:base,coverageSha256:digest(coverageBytes),reports,publicationAuthorized:false,fullCurrentTruthQualified:false};
fs.writeFileSync(path.join(root,'flashscore-persisted-lineage.json'),JSON.stringify(result));
console.log(JSON.stringify({candidates:reports.length,persistedLineageVerified:reports.filter(r=>r.persistedLineageVerified).length,holds:reports.filter(r=>!r.persistedLineageVerified).map(r=>({path:r.path,reason:r.reason}))}));
