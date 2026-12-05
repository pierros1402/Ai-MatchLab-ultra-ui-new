import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {performance} from 'node:perf_hooks';
import {capturePublicationArchive} from './capture-publication-archive.mjs';
import {verifyProspectivePublicationOutputs} from './verify-prospective-publication-outputs.mjs';
import {preserveHistoryCheckpoint,verifyHistoryCheckpoint,restoreHistoryCheckpoint} from '../engine-v1/storage/history-preservation.js';
import {signature} from '../engine-v1/value/unified-shadow.js';

test('real local Git archive captures, verifies and restores coupled publication bytes after interruption',t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'aiml-publication-archive-'));
 t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
 const root=path.join(temp,'source'),remote=path.join(temp,'archive.git'),dest=path.join(temp,'restored');
 fs.mkdirSync(root);
 const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 git(temp,'init','--bare',remote);
 git(root,'init','-b','main');
 git(root,'config','user.name','Isolated archive test');git(root,'config','user.email','test@example.invalid');
 git(root,'remote','add','origin',remote);
 assert.equal(git(root,'remote','get-url','origin'),remote);
 const day='2026-12-05', projection={policyId:'unified-public-u1-incremental-v1',date:day,status:'AVAILABLE',picks:[],count:0,records:[{signature:'a'.repeat(64)}],summary:{picks:0}};
 const signed={...projection,projectionSignature:signature(projection)};
 const files={[`data/value-unified/${day}/public-plan.json`]:signed,[`data/value-comparison/${day}.json`]:{date:day,ok:true,unifiedPlan:signed,plans:{}}};
 for(const id of ['A','A2','B','B2']){
  files[`data/value-plans/${day}/plan-${id.toLowerCase()}.json`]={date:day,count:0,picks:[]};
  files[`data/value-comparison/${day}.json`].plans[id]={summary:{picks:0},picks:[]};
 }
 const write=(p,body)=>{const target=path.join(root,p);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,JSON.stringify(body)+'\n')};
 for(const [p,body] of Object.entries(files))write(p,body);
 git(root,'add','data');git(root,'commit','-m','synthetic isolated input');
 const sourceCommit=git(root,'rev-parse','HEAD');
 const original=new Map(Object.keys(files).map(p=>[p,fs.readFileSync(path.join(root,p))]));
 const verifyAt=r=>verifyProspectivePublicationOutputs(day,{readBytes:p=>fs.readFileSync(path.join(r,p))});
 const options={env:{HISTORY_PRESERVATION_REQUIRED:'1',GITHUB_RUN_ID:'123',GITHUB_RUN_ATTEMPT:'1'},head:()=>git(root,'rev-parse','HEAD'),verifyOutputs:()=>verifyAt(root),preserve:args=>preserveHistoryCheckpoint({...args,root}),verifyArchive:args=>verifyHistoryCheckpoint({...args,root})};
 const started=performance.now(),receipt=capturePublicationArchive(day,options),captureMs=performance.now()-started;
 assert.equal(receipt.sourceCommit,sourceCommit);assert.equal(receipt.resumeAuthorized,false);assert.equal(receipt.publicationAuthorized,false);
 assert.equal(git(root,'status','--porcelain'),'');assert.equal(git(root,'rev-parse','HEAD'),sourceCommit);
 assert.equal(git(remote,'for-each-ref','--format=%(refname)','refs/heads'),'refs/heads/codex/history-archive');
 assert.equal(git(remote,'rev-parse','refs/heads/codex/history-archive'),receipt.archiveCommit);
 // Simulate an interrupted later stage leaving corrupt mutable output.
 const comparison=`data/value-comparison/${day}.json`;
 fs.writeFileSync(path.join(root,comparison),'partial crash output');
 assert.throws(()=>verifyAt(root));
 const restoreStart=performance.now();
 const restored=restoreHistoryCheckpoint({root,ref:receipt.archiveCommit,manifestPath:receipt.manifestPath,destination:dest});
 const restoreMs=performance.now()-restoreStart;
 assert.equal(restored.publicationApproved,false);
 assert.deepEqual(verifyAt(dest).outputs,receipt.outputs);
 for(const [p,bytes] of original)assert.deepEqual(fs.readFileSync(path.join(dest,p)),bytes);
 assert.equal(fs.readFileSync(path.join(root,comparison),'utf8'),'partial crash output');
 assert.throws(()=>restoreHistoryCheckpoint({root,ref:receipt.archiveCommit,manifestPath:receipt.manifestPath,destination:dest}),/destination_must_be_new/);
 assert.equal(git(root,'rev-parse','HEAD'),sourceCommit);
 assert.equal(git(remote,'rev-parse','refs/heads/codex/history-archive'),receipt.archiveCommit);
 t.diagnostic(JSON.stringify({status:'PASS_ISOLATED_ARCHIVE_ROUNDTRIP',files:original.size,captureMs:Math.round(captureMs),restoreMs:Math.round(restoreMs),productionWrites:0,resumeAuthorized:false}));
});
