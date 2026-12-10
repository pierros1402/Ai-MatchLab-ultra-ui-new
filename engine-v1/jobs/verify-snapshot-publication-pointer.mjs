import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {validateDeploySnapshotManifest,canonicalBufferSha256,canonicalTextBuffer} from '../core/deploy-snapshot-release-contract.js';
const validDay=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
const hash=h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h);
const pointer='data/deploy-snapshots/latest.json';
const parse=(read,p)=>JSON.parse(read(p));
export function verifyPublicationPointer(read,{repairDay=null}={}){
 const latest=parse(read,pointer);
 if(latest.ok!==true||!validDay(latest.date)||!hash(latest.hash)||!Number.isFinite(Date.parse(latest.generatedAt)))throw Error('publication_pointer_invalid');
 const root='data/deploy-snapshots/'+latest.date+'/';
 if(latest.manifest!==root+'manifest.json'||latest.fixtures!==root+'fixtures.json'||latest.value!==root+'value.json'||latest.detailsDir!==root+'details')throw Error('publication_pointer_paths_invalid');
 const manifest=parse(read,root+'manifest.json');
 const check=validateDeploySnapshotManifest(manifest,latest.date);
 if(!check.ok||manifest.version!=='deploy-snapshot-v2'||!Number.isFinite(Date.parse(manifest.generatedAt)))throw Error('publication_manifest_invalid:'+check.errors.join(','));
 const changed=latest.hash!==manifest.hash||latest.generatedAt!==manifest.generatedAt;
 if(changed&&repairDay!==latest.date)throw Error('publication_pointer_mismatch');
 if(changed&&Date.parse(manifest.generatedAt)<Date.parse(latest.generatedAt))throw Error('publication_pointer_time_regression');
 // A pointer repair is not permission to change any data or rebuild frozen picks.
 // Verify every manifest-bound payload before proposing the exact new pointer.
 for(const [name,digest] of Object.entries(manifest.fileHashes))if(canonicalBufferSha256(read(root+name))!==digest)throw Error('publication_payload_hash_mismatch:'+name);
 for(const d of manifest.details){const bytes=read(root+'details/'+d.file);if(canonicalTextBuffer(bytes).length!==d.bytes||canonicalBufferSha256(bytes)!==d.sha256)throw Error('publication_detail_hash_mismatch:'+d.file);}
 return {changed,latest:changed?{...latest,hash:manifest.hash,generatedAt:manifest.generatedAt}:latest};
}
export function runPointerGate({repoRoot=process.cwd(),mode,day,ref='HEAD'}){
 const git=args=>execFileSync('git',args,{cwd:repoRoot,maxBuffer:64*1024*1024});
 if(mode==='verify-commit'){
  if(ref!=='HEAD'&&!/^[a-f0-9]{40}$/.test(ref))throw Error('publication_ref_invalid');
  return verifyPublicationPointer(p=>git(['show',ref+':'+p]));
 }
 if(mode==='verify-index')return verifyPublicationPointer(p=>git(['show',':'+p]));
 if(mode!=='repair-index'||!validDay(day))throw Error('publication_mode_invalid');
 const result=verifyPublicationPointer(p=>git(['show',':'+p]),{repairDay:day});
 if(result.changed){
  const file=path.join(repoRoot,pointer),original=git(['show',':'+pointer]);
  if(!fs.readFileSync(file).equals(original))throw Error('publication_pointer_unstaged_drift');
  const temp=file+'.pointer-repair-'+process.pid;
  try{fs.writeFileSync(temp,JSON.stringify(result.latest,null,2),{flag:'wx'});fs.renameSync(temp,file);}finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
  git(['add','--',pointer]);
 }
 verifyPublicationPointer(p=>git(['show',':'+p]));
 return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [mode,arg]=process.argv.slice(2);
 console.log(JSON.stringify(runPointerGate({mode,day:arg,ref:arg??'HEAD'})));
}
