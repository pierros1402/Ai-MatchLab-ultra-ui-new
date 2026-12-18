import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {isDeepStrictEqual as same} from 'node:util';
import {qualifyOccurrenceAdmission} from './reviewed-occurrence-admission.js';

// Private, non-active candidate lease. Neither this path nor its Git ref
// authorizes suppression, publication, settlement or a production push.
export const LEASE_PATH='data/fixture-occurrence-admission-lease.json';
const SCHEMA='ai-matchlab.private-occurrence-admission-lease-v1';
const MAX=80*1024*1024;
const sha=/^[a-f0-9]{40}$/;
const privateRef=/^refs\/ai-matchlab\/occurrence-admission\/[a-z0-9-]+$/;
const denied=reason=>({status:'HOLD',reason,productionWrite:false,publicationAuthorized:false,activationAuthorized:false});
function demand(v,reason){if(!v)throw Error(reason);}
const parse=b=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));
function decode(s){
  demand(typeof s==='string'&&s.length<=MAX,'LEASE_ENCODING');
  const b=Buffer.from(s,'base64');demand(b.toString('base64')===s,'LEASE_ENCODING');return b;
}
export function buildPrivateOccurrenceLease(input){
  const admission=qualifyOccurrenceAdmission(input);
  if(admission.status!=='PRIVATE_ADMISSION_CANDIDATE_VERIFIED')return admission;
  const envelope={schema:SCHEMA,admission,evidence:input.evidenceBytes.toString('base64'),
    manifest:input.manifestBytes.toString('base64'),rawSources:[...input.rawSources].sort(([a],[b])=>a.localeCompare(b)).map(([day,raw])=>({day,bytes:raw.toString('base64')}))};
  const bytes=Buffer.from(JSON.stringify(envelope)+'\n');
  if(bytes.length>MAX)return denied('LEASE_SIZE');
  return {status:'PRIVATE_LEASE_BUILT',bytes,admission};
}
export function verifyPrivateOccurrenceLease(bytes,context){
  try{
    demand(Buffer.isBuffer(bytes)&&bytes.length<=MAX,'LEASE_SIZE');
    const e=parse(bytes);
    demand(e.schema===SCHEMA&&Array.isArray(e.rawSources)&&e.rawSources.length<=14,'LEASE_SCHEMA');
    const rawSources=new Map(e.rawSources.map(r=>[r.day,decode(r.bytes)]));
    demand(rawSources.size===e.rawSources.length,'LEASE_DUPLICATE_SOURCE');
    const a=qualifyOccurrenceAdmission({...context,evidenceBytes:decode(e.evidence),manifestBytes:decode(e.manifest),rawSources});
    demand(a.status==='PRIVATE_ADMISSION_CANDIDATE_VERIFIED',a.reason);
    demand(same(a,e.admission),'LEASE_ADMISSION_DRIFT');
    return a;
  }catch(err){return denied(String(err?.message||err));}
}
function git(repo,args,opts={}){
  const env={...process.env};
  for(const key of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES','GIT_NAMESPACE'])delete env[key];
  return execFileSync('git',['-C',repo,...args],{maxBuffer:MAX+1024*1024,...opts,env:{...env,...opts.env}});
}
const g=(repo,args,opts)=>git(repo,args,opts).toString('utf8').trim();
function checkBase(repo,pin){
  demand(pin&&sha.test(pin.inputSha)&&sha.test(pin.inputDataTree),'BASE_PIN');
  demand(g(repo,['rev-parse',pin.inputSha+':data'])===pin.inputDataTree,'BASE_DATA_TREE_DRIFT');
  let existing=g(repo,['ls-tree',pin.inputSha,'--',LEASE_PATH]);
  demand(!existing,'EXISTING_LEASE_REQUIRES_SEPARATE_RENEWAL');
}
function checkCandidate(repo,commit,pin){
  demand(sha.test(commit),'LEASE_COMMIT');
  demand(g(repo,['rev-list','--parents','-n','1',commit])===commit+' '+pin.inputSha,'LEASE_PARENT_DRIFT');
  demand(g(repo,['diff','--name-status',pin.inputSha,commit,'--'])==='A\t'+LEASE_PATH,'LEASE_PATH_SCOPE');
  demand(/^100644 blob [a-f0-9]{40}\t/.test(g(repo,['ls-tree',commit,'--',LEASE_PATH])),'LEASE_FILE_MODE');
  return git(repo,['show',commit+':'+LEASE_PATH]);
}
// Writes Git objects only, using an independent temporary index; no ref,
// working tree, active manifest or canonical file is modified.
export function preparePrivateOccurrenceLeaseCommit({repo,context,bytes}){
  let temp;
  try{
    checkBase(repo,context.pin);
    const a=verifyPrivateOccurrenceLease(bytes,context);
    demand(a.status==='PRIVATE_ADMISSION_CANDIDATE_VERIFIED',a.reason);
    temp=fs.mkdtempSync(path.join(os.tmpdir(),'matchlab-lease-index-'));
    const env={GIT_INDEX_FILE:path.join(temp,'index')};
    git(repo,['read-tree',context.pin.inputSha],{env});
    const blob=g(repo,['hash-object','-w','--stdin'],{input:bytes});
    git(repo,['update-index','--add','--cacheinfo','100644,'+blob+','+LEASE_PATH],{env});
    const tree=g(repo,['write-tree'],{env});
    const identity={GIT_AUTHOR_NAME:'MatchLab Private Lease',GIT_AUTHOR_EMAIL:'lease@invalid',GIT_COMMITTER_NAME:'MatchLab Private Lease',GIT_COMMITTER_EMAIL:'lease@invalid'};
    const commit=g(repo,['-c','commit.gpgsign=false','commit-tree',tree,'-p',context.pin.inputSha,'-m','Private occurrence admission lease candidate'],{env:identity});
    demand(checkCandidate(repo,commit,context.pin).equals(bytes),'LEASE_READBACK_BYTES');
    return {status:'PRIVATE_LEASE_COMMIT_PREPARED',commit,base:context.pin.inputSha,productionWrite:false,publicationAuthorized:false,activationAuthorized:false};
  }catch(err){return denied(String(err?.message||err));}
  finally{if(temp)fs.rmSync(temp,{recursive:true,force:true});}
}
// Optimistic CAS. Only a dedicated private ref may be updated; a competing
// writer or a stale/expired proposal cannot move it. Never pushes a remote.
export function advancePrivateOccurrenceLeaseRef({repo,ref,commit,context}){
  try{
    demand(privateRef.test(ref),'PRIVATE_REF_REQUIRED');
    checkBase(repo,context.pin);
    const raw=checkCandidate(repo,commit,context.pin);
    const a=verifyPrivateOccurrenceLease(raw,context);
    demand(a.status==='PRIVATE_ADMISSION_CANDIDATE_VERIFIED',a.reason);
    demand(g(repo,['rev-parse','--verify',ref])===context.pin.inputSha,'REF_LEASE_CONFLICT');
    git(repo,['update-ref','--no-deref',ref,commit,context.pin.inputSha]);
    return {status:'PRIVATE_LEASE_REF_ADVANCED',commit,base:context.pin.inputSha,expiresAtMs:a.expiresAtMs,productionWrite:false,publicationAuthorized:false,activationAuthorized:false};
  }catch(err){return denied(String(err?.message||err));}
}
export function rollbackPrivateOccurrenceLeaseRef({repo,ref,commit,pin}){
  try{
    demand(privateRef.test(ref),'PRIVATE_REF_REQUIRED');
    checkBase(repo,pin);checkCandidate(repo,commit,pin);
    demand(g(repo,['rev-parse','--verify',ref])===commit,'ROLLBACK_REF_CONFLICT');
    git(repo,['update-ref','--no-deref',ref,pin.inputSha,commit]);
    return {status:'PRIVATE_LEASE_REF_ROLLED_BACK',base:pin.inputSha,productionWrite:false,publicationAuthorized:false,activationAuthorized:false};
  }catch(err){return denied(String(err?.message||err));}
}
