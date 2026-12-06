// Bounded same-workspace recovery. No cross-run restore, commit or sync authority.
import {spawnSync} from 'node:child_process';
import {athensDayKey,shiftDay} from '../engine-v1/core/daykey.js';
import {verifyProspectivePublicationOutputs} from './verify-prospective-publication-outputs.mjs';

export function runPublicationComparisonStage(day,{
 today=athensDayKey, run=spawnSync, verify=verifyProspectivePublicationOutputs, log=console.log
}={}){
 function admission(){
  const current=today();
  if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day||day<current||day>shiftDay(current,1)||day<'2026-10-18')throw Error('comparison_recovery_outside_prospective_window');
 }
 // Retry only the comparison stage, not capture or finalization. A child
 // failure is not proof of a transient error; only explicitly recognized
 // temporary OS spawn errors are retryable. All logical failures hold.
 admission();
 const args=['engine-v1/jobs/build-value-plan-comparison-day.js','--date='+day,'--write'];
 let attempts=0;
 for(;attempts<2;){
  admission();attempts++;
  const result=run(process.execPath,args,{stdio:'inherit',windowsHide:true});
  if(result?.error){
   if(attempts===1&&['EAGAIN','EBUSY'].includes(result.error.code)){
    log(JSON.stringify({stage:'comparison',reason:'temporary_spawn_failure',attempt:attempts,retry:true}));
    continue;
   }
   throw result.error;
  }
  if(result?.status!==0||result.signal)throw Error('comparison_stage_failed:'+String(result?.signal||(result?.status??'unknown')));
  admission();
  const receipt=verify(day);
  if(receipt?.ok!==true||receipt.day!==day||receipt.publicationAuthorized!==false||receipt.resumeAuthorized!==false)throw Error('comparison_boundary_not_verified');
  return {ok:true,day,attempts,receipt,publicationAuthorized:false,resumeAuthorized:false};
 }
 throw Error('comparison_retry_budget_exhausted');
}

import {fileURLToPath} from 'node:url';
import path from 'node:path';
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))console.log(JSON.stringify(runPublicationComparisonStage(process.argv[2])));
