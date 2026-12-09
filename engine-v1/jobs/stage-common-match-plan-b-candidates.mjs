import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {digest} from '../value/unified-shadow.js';
import {readCommonMatchPlanBCandidate} from '../value/common-match-plan-b-capture-store.js';
import {validateMarketSelectedPlanAObservation} from '../value/market-selected-plan-a-observation.js';
import {marketSelectedPlanAStartDay} from '../value/market-selected-plan-a-cycle.js';
export function stageCommonMatchPlanBCandidates({root,day,env=process.env,clock=()=>new Date().toISOString()}){
 if(env.AIML_COMMON_MATCH_PLAN_B_CHECKPOINT_ENABLED!=='1')return {status:'NOT_APPLICABLE',files:[],publicationAuthorized:false};
 let start;
 try{start=marketSelectedPlanAStartDay(env);}catch(error){return {status:'HOLD',reason:String(error.message||error),files:[],publicationAuthorized:false};}
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day||'')||!Number.isFinite(Date.parse(day+'T00:00:00Z'))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day)throw Error('common_plan_b_stage_day_invalid');
 if(start===null||day<start)return {status:'NOT_APPLICABLE',files:[],publicationAuthorized:false};
 if(env.GITHUB_ACTIONS!=='true')throw Error('common_plan_b_stage_requires_workflow');
 const git=(...args)=>execFileSync('git',['-C',root,...args],{maxBuffer:64*1024*1024});
 if(path.resolve(git('rev-parse','--show-toplevel').toString().trim())!==path.resolve(root))throw Error('common_plan_b_stage_root_invalid');
 const relDir='data/common-match-plan-b-candidates/'+day,dir=path.join(root,relDir);
 const tracked=git('ls-tree','-r','--name-only','HEAD','--',relDir).toString().split('\n').filter(Boolean);
 if(!fs.existsSync(dir)){if(tracked.length)throw Error('common_plan_b_stage_missing_history');return {status:'NO_CANDIDATES',files:[],publicationAuthorized:false};}
 if(fs.realpathSync(dir)!==path.join(fs.realpathSync(root),relDir))throw Error('common_plan_b_stage_path_escape');
 const entries=fs.readdirSync(dir,{withFileTypes:true});
 const files=[],held=[],expected=new Map();
 for(const entry of entries){
  if(!entry.isFile()||! /^[a-f0-9]{64}\.json$/.test(entry.name))throw Error('common_plan_b_stage_entry_invalid');
  const rel=relDir+'/'+entry.name,file=path.join(root,rel),bytes=fs.readFileSync(file);
  const observation=readCommonMatchPlanBCandidate(file,digest(bytes));
  if(observation.date!==day)throw Error('common_plan_b_stage_day_mismatch');
  const aDir='data/market-selected-plan-a-candidates/'+day;
  const aPaths=git('ls-tree','-r','--name-only','HEAD','--',aDir).toString().split('\n').filter(Boolean);
  const matching=aPaths.filter(p=>{
   const a=validateMarketSelectedPlanAObservation(JSON.parse(git('show','HEAD:'+p).toString('utf8')));
   if(p!==aDir+'/'+a.observationSignature+'.json'||a.date!==day)throw Error('common_plan_b_stage_shared_path_invalid');
   return a.sourceCaptureSignature===observation.sourceCaptureSignature&&JSON.stringify(a.sourceCapture)===JSON.stringify(observation.sourceCapture);
  });
  if(matching.length!==1)throw Error('common_plan_b_stage_shared_committed_capture_required');
  if(tracked.includes(rel)){if(!git('show','HEAD:'+rel).equals(bytes))throw Error('common_plan_b_stage_immutable_change');continue;}
  const now=Date.parse(clock());
  if(!Number.isFinite(now)||now<Date.parse(observation.generatedAt)||observation.matches.some(p=>now>=Date.parse(p.kickoffUtc))){held.push(rel);continue;}
  // Refuse filters or attributes which would change committed evidence bytes.
  const raw=execFileSync('git',['-C',root,'hash-object','--stdin'],{input:bytes}).toString().trim();
  const filtered=git('hash-object','--path='+rel,file).toString().trim();
  if(raw!==filtered)throw Error('common_plan_b_stage_filter_mismatch');
  files.push(rel);expected.set(rel,raw);
 }
 for(const rel of tracked)if(!entries.some(e=>rel===relDir+'/'+e.name))throw Error('common_plan_b_stage_missing_history');
 if(git('diff','--cached','--name-only','--', 'data/common-match-plan-b-candidates').toString().trim())throw Error('common_plan_b_stage_preexisting_index');
 if(files.length){
  // Stage the validated bytes, not a second unverified read of the worktree.
  // Git's index transaction is atomic across this exact list of additions.
  const entries=files.map(rel=>{
   const file=path.join(root,rel),bytes=fs.readFileSync(file);
   const observation=readCommonMatchPlanBCandidate(file,digest(bytes));
   const now=Date.parse(clock());
   if(!Number.isFinite(now)||now<Date.parse(observation.generatedAt)||observation.matches.some(p=>now>=Date.parse(p.kickoffUtc)))throw Error('common_plan_b_stage_deadline_crossed');
   const oid=execFileSync('git',['-C',root,'hash-object','-w','--stdin'],{input:bytes}).toString().trim();
   if(oid!==expected.get(rel))throw Error('common_plan_b_stage_bytes_changed');
   return '100644 '+oid+'\t'+rel+'\n';
  }).join('');
  if(git('diff','--cached','--name-only','--','data/common-match-plan-b-candidates').toString().trim())throw Error('common_plan_b_stage_preexisting_index');
  execFileSync('git',['-C',root,'update-index','--index-info'],{input:entries});
  const actual=git('diff','--cached','--no-renames','--name-status','--','data/common-match-plan-b-candidates').toString().trim().split('\n').sort();
  if(JSON.stringify(actual)!==JSON.stringify(files.map(rel=>'A\t'+rel).sort()))throw Error('common_plan_b_stage_index_scope_mismatch');
  for(const rel of files)if(git('rev-parse',':'+rel).toString().trim()!==expected.get(rel))throw Error('common_plan_b_stage_index_bytes_mismatch');
 }
 return {status:held.length?'HOLD':files.length?'STAGED_CANDIDATE':'UNCHANGED',files,held,publicationAuthorized:false};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 console.log(JSON.stringify(stageCommonMatchPlanBCandidates({root:process.cwd(),day:process.argv[2]})));
}
