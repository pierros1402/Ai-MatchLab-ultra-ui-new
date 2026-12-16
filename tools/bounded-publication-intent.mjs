import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateDeploySnapshotManifest,canonicalBufferSha256,canonicalTextBuffer} from '../engine-v1/core/deploy-snapshot-release-contract.js';
const dayValid=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
const shaValid=s=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s);
const hashValid=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
export const intentPath=d=>{if(!dayValid(d))throw Error('invalid_publication_day');return 'data/bounded-publication-intents/'+d+'.json';};
export function readRelease(read,day){
 intentPath(day);
 const root='data/deploy-snapshots/'+day+'/';
 const m=JSON.parse(read(root+'manifest.json'));
 const v=validateDeploySnapshotManifest(m,day);
 if(!v.ok||m.version!=='deploy-snapshot-v2'||!Number.isFinite(Date.parse(m.generatedAt)))throw Error('invalid_publication_manifest');
 for(const [name,digest] of Object.entries(m.fileHashes))if(canonicalBufferSha256(read(root+name))!==digest)throw Error('publication_payload_mismatch:'+name);
 for(const d of m.details){const b=read(root+'details/'+d.file);if(canonicalTextBuffer(b).length!==d.bytes||canonicalBufferSha256(b)!==d.sha256)throw Error('publication_detail_mismatch:'+d.file);}
 return {hash:m.hash,generatedAt:m.generatedAt};
}
export function validateIntent(p,day){
 if(!p||Object.keys(p).sort().join(',')!=='day,generatedAt,manifestHash,schema,sourceSha,state'||p.schema!=='ai-matchlab.bounded-publication-intent.v1'||p.day!==day||!dayValid(day)||!shaValid(p.sourceSha)||!hashValid(p.manifestHash)||!Number.isFinite(Date.parse(p.generatedAt))||p.state!=='PENDING')throw Error('invalid_publication_intent');
 return p;
}
export function validateReceipt(p,day){
 if(!p||Object.keys(p).sort().join(',')!=='day,generatedAt,intent,manifestHash,schema,state,verifiedRef'||p.schema!=='ai-matchlab.bounded-publication-receipt.v1'||p.day!==day||p.state!=='COMPLETED'||!shaValid(p.verifiedRef))throw Error('invalid_publication_receipt');
 validateIntent(p.intent,day);
 reconcileIntent({intent:p.intent,current:{hash:p.manifestHash,generatedAt:p.generatedAt},ancestor:true});
 return p;
}
export function reconcileIntent({intent,current,ancestor}){
 validateIntent(intent,intent.day);
 if(ancestor!==true)throw Error('publication_source_ancestry_unproven');
 if(!hashValid(current?.hash)||!Number.isFinite(Date.parse(current.generatedAt)))throw Error('invalid_current_release');
 const old=Date.parse(intent.generatedAt),next=Date.parse(current.generatedAt);
 if(next<old||(next===old&&current.hash!==intent.manifestHash))throw Error('publication_release_regression_or_conflict');
 return {state:'PENDING',superseded:current.hash!==intent.manifestHash,manifestHash:current.hash,generatedAt:current.generatedAt};
}
export function recordIntent({day,sourceSha,read,previous=null}){
 if(!shaValid(sourceSha))throw Error('invalid_publication_source');
 const release=readRelease(read,day);
 if(previous){validateIntent(previous,day);if(Date.parse(release.generatedAt)<Date.parse(previous.generatedAt)||(Date.parse(release.generatedAt)===Date.parse(previous.generatedAt)&&release.hash!==previous.manifestHash))throw Error('publication_intent_regression_or_conflict');}
 return {schema:'ai-matchlab.bounded-publication-intent.v1',day,sourceSha,manifestHash:release.hash,generatedAt:release.generatedAt,state:'PENDING'};
}
// Stage the intent in the same commit as the verified repair; never in a later
// job. SourceSha is the repair parent, not the self-referential commit SHA.
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [action,day]=process.argv.slice(2);
 if(action==='inspect'){
  const git=args=>execFileSync('git',args,{maxBuffer:64*1024*1024});
  const ref=git(['rev-parse','HEAD']).toString().trim();
  const file=intentPath(day);
  const intent=validateIntent(JSON.parse(git(['show',ref+':'+file])),day);
  git(['merge-base','--is-ancestor',intent.sourceSha,ref]);
  const current=readRelease(p=>git(['show',ref+':'+p]),day);
  console.log(JSON.stringify({day,ref,...reconcileIntent({intent,current,ancestor:true})}));
 }else if(action==='complete'){
  const git=args=>execFileSync('git',args,{maxBuffer:64*1024*1024});
  const ref=git(['rev-parse','HEAD']).toString().trim();
  const file=intentPath(day);
  if(git(['status','--porcelain','--untracked-files=all']).length)throw Error('publication_completion_dirty_checkout');
  const intent=validateIntent(JSON.parse(git(['show',ref+':'+file])),day);
  git(['merge-base','--is-ancestor',intent.sourceSha,ref]);
  const current=readRelease(p=>git(['show',ref+':'+p]),day);
  reconcileIntent({intent,current,ancestor:true});
  // Completion independently repeats the public proof, not a caller-supplied boolean.
  execFileSync('bash',['tools/retry-bounded-value-publication.sh',day,ref,'--verify-only'],{stdio:'inherit',timeout:180000});
  if(git(['ls-remote','origin','refs/heads/main']).toString().trim()!==ref+'\trefs/heads/main')throw Error('publication_completion_remote_drift');
  if(!fs.readFileSync(file).equals(git(['show',ref+':'+file])))throw Error('publication_completion_intent_drift');
  const receipt={schema:'ai-matchlab.bounded-publication-receipt.v1',day,intent,verifiedRef:ref,manifestHash:current.hash,generatedAt:current.generatedAt,state:'COMPLETED'};
  const receiptFile='data/bounded-publication-intents/'+day+'.json';
  const temp=receiptFile+'.tmp-'+process.pid;
  try{fs.writeFileSync(temp,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});fs.renameSync(temp,receiptFile);}finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
  git(['add','--',receiptFile]);
  if(!git(['show',':'+receiptFile]).equals(fs.readFileSync(receiptFile)))throw Error('publication_receipt_index_mismatch');
  validateReceipt(JSON.parse(git(['show',':'+receiptFile])),day);
  console.log(JSON.stringify(receipt));
 }else if(action==='list'){
  const files=execFileSync('git',['ls-tree','-r','--name-only','-z','HEAD','--','data/bounded-publication-intents/'],{maxBuffer:16*1024*1024}).toString().split('\0').filter(Boolean);
  for(const file of files.sort()){
   const m=/^data\/bounded-publication-intents\/(\d{4}-\d{2}-\d{2})\.json$/.exec(file);
   if(!m||!dayValid(m[1]))throw Error('invalid_publication_intent_inventory');
   const p=JSON.parse(execFileSync('git',['show','HEAD:'+file]));
   if(p.state==='COMPLETED'){
    validateReceipt(p,m[1]);
    execFileSync('git',['merge-base','--is-ancestor',p.verifiedRef,'HEAD']);
    execFileSync('git',['merge-base','--is-ancestor',p.intent.sourceSha,p.verifiedRef]);
    // A structurally valid receipt must also bind to the immutable release
    // and pending intent that existed at its claimed verification commit.
    const read=name=>execFileSync('git',['show',p.verifiedRef+':'+name],{maxBuffer:64*1024*1024});
    const bound=validateIntent(JSON.parse(read(file)),m[1]);
    if(JSON.stringify(bound)!==JSON.stringify(p.intent))throw Error('publication_receipt_intent_binding_mismatch');
    const release=readRelease(read,m[1]);
    if(release.hash!==p.manifestHash||release.generatedAt!==p.generatedAt)throw Error('publication_receipt_release_binding_mismatch');
    continue;
   }
   validateIntent(p,m[1]);
   console.log(m[1]);
  }
 }else if(action==='record'){
 const git=args=>execFileSync('git',args,{maxBuffer:64*1024*1024});
 const file=intentPath(day);
 const sourceSha=git(['rev-parse','HEAD']).toString().trim();
 const tracked=git(['ls-files','--',file]).toString().trim();
 const stored=tracked?JSON.parse(git(['show','HEAD:'+file])):null;
 const previous=stored?.state==='COMPLETED'?validateReceipt(stored,day).intent:stored;
 if(stored?.state==='COMPLETED'){
  git(['merge-base','--is-ancestor',stored.verifiedRef,sourceSha]);
  const release=readRelease(p=>git(['show',':'+p]),day);
  if(Date.parse(release.generatedAt)<Date.parse(stored.generatedAt)||(Date.parse(release.generatedAt)===Date.parse(stored.generatedAt)&&release.hash!==stored.manifestHash))throw Error('publication_completed_release_regression_or_conflict');
 }
 if(tracked&&!fs.readFileSync(file).equals(git(['show','HEAD:'+file])))throw Error('publication_intent_worktree_drift');
 if(!tracked&&fs.existsSync(file))throw Error('publication_intent_untracked_collision');
 if(previous){
  validateIntent(previous,day);
  git(['merge-base','--is-ancestor',previous.sourceSha,sourceSha]);
 }
 if(git(['diff','--cached','--name-only','--',file]).length)throw Error('publication_intent_preexisting_index_change');
 const next=recordIntent({day,sourceSha,previous,read:p=>git(['show',':'+p])});
 fs.mkdirSync(path.dirname(file),{recursive:true});
 const temp=file+'.tmp-'+process.pid;
 try{fs.writeFileSync(temp,JSON.stringify(next,null,2)+'\n',{flag:'wx'});fs.renameSync(temp,file);}finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
 git(['add','--',file]);
 if(!git(['show',':'+file]).equals(fs.readFileSync(file)))throw Error('publication_intent_index_mismatch');
 console.log(JSON.stringify(next));
 }else throw Error('invalid_publication_intent_action');
}
