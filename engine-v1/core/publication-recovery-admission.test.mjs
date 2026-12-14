import test from 'node:test';
import assert from 'node:assert/strict';
import {recoveryAdmission as decide, completeInventory} from './publication-recovery-admission.mjs';
const now=Date.parse('2026-11-29T06:00:00Z'), dayStart=Date.parse('2026-11-28T22:00:00Z');
const attempt=(t)=>({status:'completed',event:'workflow_dispatch',created_at:t});
const base={runs:[],writers:[],now,dayStart,targetDay:'2026-11-29'};
test('admits first recovery',()=>assert.equal(decide(base),'dispatch'));
test('active writer blocks recovery',()=>assert.equal(decide({...base,writers:[{status:'in_progress'}]}),'active'));
test('active Daily blocks recovery',()=>assert.equal(decide({...base,runs:[{status:'queued'}]}),'active'));
test('two attempts exhaust budget',()=>assert.equal(decide({...base,runs:[attempt('2026-11-29T01:00:00Z'),attempt('2026-11-29T02:00:00Z')]}),'retry_budget_exhausted'));
test('recent attempt blocks repeat',()=>assert.equal(decide({...base,runs:[attempt('2026-11-29T05:55:00Z')]}),'cooldown'));
test('old attempt does not consume current budget',()=>assert.equal(decide({...base,runs:[attempt('2026-11-28T20:00:00Z')]}),'dispatch'));
test('missing evidence fails closed',()=>assert.equal(decide({...base,writers:null}),'invalid_evidence'));
test('invalid timestamp fails closed',()=>assert.equal(decide({...base,runs:[attempt('bad')]}),'invalid_evidence'));
test('incomplete inventory denies admission',()=>assert.throws(()=>completeInventory({total_count:101,workflow_runs:[{id:1}]}),/incomplete/));
test('duplicate run ids deny admission',()=>assert.throws(()=>completeInventory({total_count:2,workflow_runs:[{id:1},{id:1}]}),/incomplete/));
test('complete inventory accepted',()=>assert.deepEqual(completeInventory({total_count:1,workflow_runs:[{id:1}]}),[{id:1}]));
test('bound previous evening attempts count toward target',()=>assert.equal(decide({...base,runs:[{...attempt('2026-11-28T20:00:00Z'),display_title:'Daily deploy snapshot | 2026-11-29',run_attempt:2}]}),'retry_budget_exhausted'));
test('bound other day not counted',()=>assert.equal(decide({...base,runs:[{...attempt('2026-11-29T01:00:00Z'),display_title:'Daily deploy snapshot | 2026-11-30',run_attempt:2}]}),'dispatch'));
test('unknown writer state fails closed',()=>assert.equal(decide({...base,writers:[{status:'unknown'}]}),'invalid_evidence'));
test('future run timestamp fails closed',()=>assert.equal(decide({...base,runs:[attempt('2026-11-30T00:00:00Z')]}),'invalid_evidence'));
test('locked execution ignores dispatch cooldown but not budget',()=>{
  const recent=attempt('2026-11-29T05:55:00Z');
  assert.equal(decide({...base,runs:[recent],ignoreCooldown:true}),'dispatch');
  assert.equal(decide({...base,runs:[recent,attempt('2026-11-29T05:50:00Z')],ignoreCooldown:true}),'retry_budget_exhausted');
});

import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('shell inventory pagination is complete and fail closed', {skip:process.platform==='win32'},()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'recovery-pagination-'));
  try {
    const mock=path.join(dir,'curl');
    fs.writeFileSync(mock, `#!/usr/bin/env node
const fs=require('node:fs');
const a=process.argv.slice(2);
const page=Number(a.find(x=>x.startsWith('page=')).slice(5));
const mode=process.env.MOCK_MODE;
if(mode==='failed'&&page===2)process.exit(22);
const total=mode==='cap'?1000:mode==='empty'?0:mode==='drift'&&page===2?206:205;
const rows=Array.from({length:Math.max(0,Math.min(100,total-(page-1)*100))},(_,i)=>({id:(page-1)*100+i+1}));
if(mode==='duplicate'&&page===2)rows[0].id=1;
if(mode==='short'&&page===2)rows.pop();
fs.writeFileSync(a[a.indexOf('-o')+1],JSON.stringify({total_count:total,workflow_runs:rows}));
`,{mode:0o755});
    for(const mode of ['complete','empty','duplicate','drift','short','failed','cap']){
      const output=path.join(dir,mode+'.json');
      const run=spawnSync('bash',['-c','source tools/publication-recovery-admission.sh; recovery_inventory "$1" https://example.invalid/runs','test',output],{env:{...process.env,PATH:dir+path.delimiter+process.env.PATH,GITHUB_TOKEN:'test-only',MOCK_MODE:mode},encoding:'utf8'});
      if(mode==='complete'||mode==='empty'){
        assert.equal(run.status,0,run.stderr);
        assert.equal(completeInventory(JSON.parse(fs.readFileSync(output,'utf8'))).length,mode==='complete'?205:0);
      }else{
        assert.notEqual(run.status,0,mode);
        assert.equal(fs.existsSync(output),false,mode);
      }
    }
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('actual shell decision recovers transient Daily inventory failure without querying unrelated workflows', {skip:process.platform==='win32'},()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'daily-admission-'));
 try {
  const mock=path.join(dir,'curl');
  fs.writeFileSync(mock,`#!/usr/bin/env node
const fs=require('node:fs');
const a=process.argv.slice(2);
if(!a.includes('https://api.github.com/repos/test/repo/actions/workflows/daily-deploy-snapshot.yml/runs'))process.exit(97);
const log=process.env.MOCK_LOG;
fs.appendFileSync(log,'call\\n');
const count=fs.readFileSync(log,'utf8').trim().split('\\n').length;
const mode=process.env.MOCK_MODE;
if(mode==='outage'||(mode==='transient'&&count===1))process.exit(22);
const rows=mode==='active'?[{id:1,status:'in_progress',event:'schedule'}]:mode==='budget'?[{id:1,status:'completed',event:'workflow_dispatch',created_at:'2026-12-10T12:00:00Z',display_title:'Daily deploy snapshot | 2026-12-11',run_attempt:2}]:[];
fs.writeFileSync(a[a.indexOf('-o')+1],JSON.stringify({total_count:rows.length,workflow_runs:rows}));
`,{mode:0o755});
  fs.writeFileSync(path.join(dir,'sleep'),'#!/bin/sh\\nexit 0\\n'.replaceAll('\\n','\n'),{mode:0o755});
  for(const [mode,expected,calls] of [['transient','dispatch',2],['active','active',1],['budget','retry_budget_exhausted',1],['outage',null,3]]){
   const log=path.join(dir,mode+'.log');
   const run=spawnSync('bash',['-c','source tools/publication-recovery-admission.sh; recovery_decision 2026-12-11'],{encoding:'utf8',timeout:30000,env:{...process.env,PATH:dir+path.delimiter+process.env.PATH,GITHUB_TOKEN:'test-only',GITHUB_REPOSITORY:'test/repo',RUNNER_TEMP:dir,MOCK_MODE:mode,MOCK_LOG:log}});
   assert.equal(fs.readFileSync(log,'utf8').trim().split('\n').length,calls,mode);
   if(expected===null){assert.notEqual(run.status,0);assert.equal(run.stdout,'');}
   else{assert.equal(run.status,0,run.stderr);assert.equal(run.stdout,expected);}
  }
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
