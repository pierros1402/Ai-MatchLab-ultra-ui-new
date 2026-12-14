import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {digest} from '../value/unified-shadow.js';
import {buildThreePlanProspectiveCustody} from '../value/three-plan-prospective-custody.js';
import {projectPinnedProspectivePreview} from '../api/three-plan-prospective-preview.js';

const dirs=['market-selected-plan-a-candidates','common-match-plan-b-candidates','shadow-plan-c-candidates'];
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const validDay=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const hold=reason=>({status:'HOLD',reason,publicationAuthorized:false});
function inside(a,b){const r=path.relative(a,b);return r===''||(!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep));}

/** Discover complete shared captures from immutable Git only. Never choose
 * between multiple captures by a guessed priority or reconstruct missing picks. */
export function buildProspectiveArtifact({repoRoot,head,day,outputBase,materialize=false}={}){
 try{
  if(typeof repoRoot!=='string'||!path.isAbsolute(repoRoot)||! /^[a-f0-9]{40}$/.test(head||'')||!validDay(day))return hold('invalid_scope');
  const git=(...args)=>execFileSync('git',['-C',repoRoot,...args],{maxBuffer:64*1024*1024,timeout:30000});
  if(git('rev-parse','--is-shallow-repository').toString().trim()!=='false'||git('rev-parse',head+'^{commit}').toString().trim()!==head)return hold('invalid_history');
  let total=0;
  const groups=dirs.map(dir=>{
   const prefix='data/'+dir+'/'+day+'/';
   const files=git('ls-tree','-r','--name-only',head,'--',prefix).toString().split('\n').filter(Boolean);
   if(files.length>64)throw Error('capture_inventory_limit');
   const group=new Map();
   for(const repoPath of files){
    if(!repoPath.startsWith(prefix)||! /^[a-f0-9]{64}\.json$/.test(repoPath.slice(prefix.length)))throw Error('capture_path_invalid');
    const bytes=git('show',head+':'+repoPath);total+=bytes.length;
    if(bytes.length>32*1024*1024||total>96*1024*1024)throw Error('capture_size_limit');
    const o=JSON.parse(bytes.toString('utf8'));
    if(o.date!==day||!hash(o.sourceCaptureSignature)||!hash(o.observationSignature)||repoPath!==prefix+o.observationSignature+'.json'||group.has(o.sourceCaptureSignature))throw Error('capture_inventory_invalid');
    group.set(o.sourceCaptureSignature,{repoPath,sha256:digest(bytes)});
   }
   return group;
  });
  const shared=[...groups[0].keys()].filter(k=>groups.every(g=>g.has(k)));
  if(shared.length!==1)return hold(shared.length?'multiple_shared_captures_require_admission':'complete_shared_capture_missing');
  const anchors=groups.map(g=>g.get(shared[0]));
  const repoPath='data/deploy-snapshots/'+day+'/fixtures.json';
  const fixtureBytes=git('show',head+':'+repoPath);
  if(fixtureBytes.length>16*1024*1024)return hold('fixture_size_limit');
  const custody=buildThreePlanProspectiveCustody({repoRoot,head,day,anchors,fixtureAnchor:{repoPath,sha256:digest(fixtureBytes)}});
  if(custody.status!=='GIT_CUSTODY_VERIFIED_RESEARCH_ONLY')return hold(custody.reason||'custody_rejected');
  projectPinnedProspectivePreview(custody,day);
  const bytes=Buffer.from(JSON.stringify(custody,null,2)+'\n');
  if(bytes.length>16*1024*1024)return hold('artifact_size_limit');
  const sha256=digest(bytes),name=day+'-'+sha256+'.json';
  if(!materialize)return {status:'RESEARCH_CANDIDATE',day,head,name,sha256,publicationAuthorized:false};
  if(typeof outputBase!=='string'||!path.isAbsolute(outputBase)||fs.realpathSync(outputBase)!==outputBase||!fs.statSync(outputBase).isDirectory())return hold('output_base_invalid');
  const real=fs.realpathSync(repoRoot);
  if(inside(real,outputBase)||inside(outputBase,real))return hold('output_scope_overlap');
  const file=path.join(outputBase,name);
  const verify=()=>{
   const st=fs.lstatSync(file);
   if(!st.isFile()||st.isSymbolicLink()||st.size!==bytes.length||!fs.readFileSync(file).equals(bytes))throw Error('existing_artifact_conflict');
  };
  if(fs.existsSync(file)){verify();return {status:'UNCHANGED',day,head,file,sha256,publicationAuthorized:false};}
  const temp=fs.mkdtempSync(path.join(outputBase,'.prospective-'));
  let created=true;
  try{
   const pending=path.join(temp,'artifact.json'),fd=fs.openSync(pending,'wx',0o600);
   try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
   try{fs.linkSync(pending,file);}catch(e){if(e.code!=='EEXIST')throw e;created=false;}
   verify();
   // Durable directory entry on the supported Linux worker. No live pointer.
   const dirFd=fs.openSync(outputBase,'r');try{fs.fsyncSync(dirFd);}finally{fs.closeSync(dirFd);}
   return {status:created?'MATERIALIZED':'UNCHANGED',day,head,file,sha256,publicationAuthorized:false};
  }finally{fs.rmSync(temp,{recursive:true,force:true});}
 }catch{return hold('artifact_verification_failed');}
}

export function runProspectiveArtifact({env=process.env,args=process.argv.slice(2)}={}){
 if(env.AIML_THREE_PLAN_PROSPECTIVE_PRODUCER_ENABLED!=='1')return {status:'DISABLED',publicationAuthorized:false};
 if(args.length!==2||!['check','materialize'].includes(args[0]))return hold('invalid_arguments');
 if(args[0]==='materialize'&&env.AIML_THREE_PLAN_PROSPECTIVE_MATERIALIZE_ENABLED!=='1')return hold('write_not_authorized');
 return buildProspectiveArtifact({repoRoot:env.AIML_THREE_PLAN_PROSPECTIVE_REPO_ROOT,head:env.AIML_THREE_PLAN_PROSPECTIVE_HEAD,day:args[1],outputBase:env.AIML_THREE_PLAN_PROSPECTIVE_OUTPUT_BASE,materialize:args[0]==='materialize'});
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const result=runProspectiveArtifact();console.log(JSON.stringify(result));if(result.status==='HOLD')process.exitCode=2;
}
