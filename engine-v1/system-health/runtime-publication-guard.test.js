import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import {
  beginPublication, finishPublication, readPublicationGuard,
  publicationGuardFile, persistOpsJob, readDurableOpsJob, reconcileInterruptedSnapshotOps, recordAuxiliaryPublicationAdmission, claimInterruptedSnapshot, inspectInterruptedPublication, readLinuxProcessIdentity, classifyPublicationLeaseOwner, isPublicationProtectedRequest, acquirePublicationReadLease, publicationReadLeaseDir, waitForPublicationReadersToDrain
} from './runtime-publication-guard.js';

async function sandbox(fn) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aiml-v35e-'));
  try { await fn(root); } finally { await fs.rm(root, { recursive: true, force: true }); }
}

const args = {day:'2026-11-11', ref:'a'.repeat(40), manifestHash:'b'.repeat(64), mode:'snapshot'};

test('snapshot publication begins exclusive and HOLD is observed', async () => sandbox(async root => {
  const ticket = await beginPublication(root, args);
  assert.equal(readPublicationGuard(root).pending, true);
  assert.equal(readPublicationGuard(root).day, args.day);
  await finishPublication(root, ticket);
  assert.deepEqual(readPublicationGuard(root), {pending:false});
}));

test('second writer is denied and cannot unlock first writer', async () => sandbox(async root => {
  const a = await beginPublication(root, args);
  await assert.rejects(beginPublication(root, {...args, mode:'settlement'}), /publication_guard_existing_hold/);
  await assert.rejects(finishPublication(root, {...a, token:'00000000-0000-0000-0000-000000000000'}), /ticket_mismatch/);
  assert.equal(readPublicationGuard(root).pending, true);
  await finishPublication(root, a);
}));

test('failed publication retains journal and blocks retry', async () => sandbox(async root => {
  await beginPublication(root, args);
  assert.equal(readPublicationGuard(root).pending, true);
  await assert.rejects(beginPublication(root, args), /existing_hold/);
}));

test('malformed or truncated marker is HOLD', async () => sandbox(async root => {
  const f=publicationGuardFile(root);
  await fs.mkdir(path.dirname(f), {recursive:true});
  await fs.writeFile(f, '{broken');
  assert.equal(readPublicationGuard(root).reason, 'publication_guard_unreadable');
}));

test('invalid schema is HOLD', async () => sandbox(async root => {
  const f=publicationGuardFile(root);
  await fs.mkdir(path.dirname(f), {recursive:true});
  await fs.writeFile(f, '{}');
  assert.equal(readPublicationGuard(root).reason, 'publication_guard_invalid');
}));

test('settlement-only sync uses same exclusive publication guard', async () => sandbox(async root => {
  const ticket=await beginPublication(root,{...args, mode:'settlement'});
  assert.equal(readPublicationGuard(root).mode,'settlement');
  await finishPublication(root,ticket);
}));

test('unrelated health and control endpoints remain available', () => {
  assert.equal(isPublicationProtectedRequest('GET','/health'),false);
  assert.equal(isPublicationProtectedRequest('GET','/ops/sync-snapshot/status'),false);
  assert.equal(isPublicationProtectedRequest('POST','/ops/sync-snapshot'),false);
  assert.equal(isPublicationProtectedRequest('OPTIONS','/release'),false);
  assert.equal(isPublicationProtectedRequest('HEAD','/health'),false);
});

test('public snapshot, health and Value GET endpoints are held during publication', () => {
  for(const p of ['/release','/ready','/deploy-snapshot','/deploy-snapshot/latest',
    '/system-health','/system-health-alerts','/value-comparison','/value-picks',
    '/value-export/range','/assessment-export/range','/fixtures-runtime','/match','/odds','/api/odds']) {
    assert.equal(isPublicationProtectedRequest('GET',p),true,p);
  }
});

test('invalid day/mode rejected before marker creation', async () => sandbox(async root => {
  await assert.rejects(beginPublication(root,{...args,day:'yesterday'}),/day_invalid/);
  await assert.rejects(beginPublication(root,{...args,mode:'random'}),/mode_invalid/);
  assert.deepEqual(readPublicationGuard(root),{pending:false});
}));

test('actual production writer and server contain guard at mutation/read boundary', async () => {
  const writer=await fs.readFile(new URL('../jobs/sync-deploy-snapshot-from-github.js',import.meta.url),'utf8');
  const index=await fs.readFile(new URL('../index.js',import.meta.url),'utf8');
  const a=writer.indexOf('const publication = await beginPublication(resolveDataPath(), {');
  const b=writer.indexOf('await promoteDirectory(stageDayDir, targetDayDir, backupDir, { retainBackup: true });');
  const c=writer.indexOf('await updateRuntimeSyncState({ day, ref, manifest, latestPromoted, stats });');
  const d=writer.indexOf('await finishPublication(resolveDataPath(), publication);',c);
  assert.ok(a>=0 && a<b && b<c && c<d);
  assert.ok(index.replace(/\r\n/g,'\n').includes('app.use((req, res, next) => {\n  if (!isPublicationProtectedRequest'));
  assert.ok(index.indexOf('runtime_publication_guard_active') < index.indexOf('app.get("/deploy-snapshot/latest"'));
});


test('all declared Engine GET data routes and their HEAD equivalents fail closed', async () => {
  const index = await fs.readFile(new URL('../index.js', import.meta.url), 'utf8');
  const paths = [...index.matchAll(/app\.get\(\s*\"([^\"]+)\"/g)].map(x => x[1]);
  assert.ok(paths.length >= 30, `unexpected Engine route inventory: ${paths.length}`);
  const excluded = paths.filter(p => p === '/health' || p.startsWith('/ops/'));
  const protectedRoutes = paths.filter(p => !excluded.includes(p));
  assert.ok(protectedRoutes.includes('/plan-c-shadow'));
  assert.ok(protectedRoutes.includes('/api/matches-for-date'));
  assert.ok(protectedRoutes.includes('/match-intelligence'));
  assert.ok(protectedRoutes.includes('/details'));
  for (const route of protectedRoutes) {
    assert.equal(isPublicationProtectedRequest('GET', route), true, `GET ${route}`);
    assert.equal(isPublicationProtectedRequest('HEAD', route), true, `HEAD ${route}`);
  }
  for (const route of excluded) {
    assert.equal(isPublicationProtectedRequest('GET', route), false, `diagnostic ${route}`);
  }
});

test('new and unknown public paths are not silently exempted from publication HOLD', () => {
  for (const p of ['/new-public-data-endpoint', '/api/updated-route', '/plan-c-shadow', '/debug/deploy-snapshot']) {
    assert.equal(isPublicationProtectedRequest('GET', p), true, p);
    assert.equal(isPublicationProtectedRequest('HEAD', p), true, p);
  }
  assert.equal(isPublicationProtectedRequest('POST', '/ops/sync-snapshot'), false);
});


test('read lease blocks writer until a running reader completes', async () => sandbox(async root => {
  const release = acquirePublicationReadLease(root);
  const ticket = await beginPublication(root, args);
  await assert.rejects(waitForPublicationReadersToDrain(root, {timeoutMs:20, pollMs:2}), /not_drained/);
  release(); release();
  await waitForPublicationReadersToDrain(root, {timeoutMs:200, pollMs:2});
  await finishPublication(root, ticket);
}));

test('a request arriving after writer marker cannot obtain lease', async () => sandbox(async root => {
  const ticket = await beginPublication(root, args);
  assert.throws(() => acquirePublicationReadLease(root), /publication_read_guard_active/);
  await waitForPublicationReadersToDrain(root);
  await finishPublication(root, ticket);
}));

test('orphan lease retains HOLD and prevents data mutation', async () => sandbox(async root => {
  const leaseDir = publicationReadLeaseDir(root);
  await fs.mkdir(leaseDir,{recursive:true});
  await fs.writeFile(path.join(leaseDir,'orphan.lease'),'abandoned');
  const ticket = await beginPublication(root,args);
  await assert.rejects(waitForPublicationReadersToDrain(root,{timeoutMs:8,pollMs:2}),/not_drained/);
  assert.equal(readPublicationGuard(root).pending,true);
  // Never automatically remove an orphan or the writer guard.
  await fs.unlink(path.join(leaseDir,'orphan.lease'));
  await waitForPublicationReadersToDrain(root);
  await finishPublication(root,ticket);
}));

test('writer must acquire marker, drain readers, then promote release', async () => {
  const writer=await fs.readFile(new URL('../jobs/sync-deploy-snapshot-from-github.js',import.meta.url),'utf8');
  const index=await fs.readFile(new URL('../index.js',import.meta.url),'utf8');
  const a=writer.indexOf('const publication = await beginPublication(resolveDataPath(), {');
  const b=writer.indexOf('await waitForPublicationReadersToDrain(resolveDataPath());', a);
  const c=writer.indexOf('await promoteDirectory(stageDayDir, targetDayDir, backupDir, { retainBackup: true });',b);
  assert.ok(a>=0 && a<b && b<c);
  assert.ok(index.includes('acquirePublicationReadLease(resolveDataPath())'));
  assert.ok(index.includes('res.once("close", release)'));
});


test('settlement-only writer drains readers before updating Value artifacts', async () => {
  const writer = await fs.readFile(new URL('../jobs/sync-deploy-snapshot-from-github.js', import.meta.url), 'utf8');
  const start = writer.indexOf('async function syncValueComparison({');
  const end = writer.indexOf('export async function syncDeploySnapshotFromGithub', start);
  const body = writer.slice(start, end < 0 ? undefined : end);
  const marker = body.indexOf('const publication = await beginPublication(resolveDataPath(), {');
  const drained = body.indexOf('await waitForPublicationReadersToDrain(resolveDataPath());',marker);
  const mutation = body.indexOf('await writeFileAtomic(',drained);
  assert.ok(marker >= 0 && marker < drained && drained < mutation);
});

test('real terminated Linux reader is recovered, live reader remains protected', {skip:process.platform!=='linux'}, async () => sandbox(async root => {
  const moduleUrl=new URL('./runtime-publication-guard.js',import.meta.url).href;
  const code='const m=await import(process.argv[1]);m.acquirePublicationReadLease(process.argv[2]);process.stdout.write("READY\\n");setInterval(()=>{},1000);';
  const child=spawn(process.execPath,['--input-type=module','-e',code,moduleUrl,root],{stdio:['ignore','pipe','pipe']});
  const closed=once(child,'close');
  try {
    let output='';
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('reader readiness timeout')),5000);
      child.stdout.on('data',chunk=>{output+=chunk;if(output.includes('READY')){clearTimeout(timer);resolve();}});
      child.once('error',error=>{clearTimeout(timer);reject(error);});
      child.once('exit',()=>{clearTimeout(timer);reject(Error('reader exited before readiness'));});
    });
    const owner=readLinuxProcessIdentity(child.pid);
    assert.ok(owner);
    assert.equal(classifyPublicationLeaseOwner(owner),'LIVE');
    const ticket=await beginPublication(root,args);
    await assert.rejects(waitForPublicationReadersToDrain(root,{timeoutMs:20,pollMs:2}),/not_drained/);
    assert.equal((await fs.readdir(publicationReadLeaseDir(root))).length,1);
    child.kill('SIGKILL');
    const [,signal]=await closed;
    assert.equal(signal,'SIGKILL');
    assert.equal(classifyPublicationLeaseOwner(owner),'GONE');
    await waitForPublicationReadersToDrain(root,{timeoutMs:1000,pollMs:5});
    assert.deepEqual(await fs.readdir(publicationReadLeaseDir(root)),[]);
    assert.equal(readPublicationGuard(root).pending,true);
    await finishPublication(root,ticket);
  } finally { if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL'); await closed; }
}));

test('unknown boot or namespace, malformed and legacy evidence cannot authorize reaping', {skip:process.platform!=='linux'}, async () => sandbox(async root => {
  const self=readLinuxProcessIdentity(process.pid);
  assert.ok(self);
  assert.equal(classifyPublicationLeaseOwner(self),'LIVE');
  const dir=publicationReadLeaseDir(root);
  await fs.mkdir(dir,{recursive:true});
  const rows=[
    JSON.stringify({schema:'aiml.publication-read-lease.v2',owner:{...self,bootId:'00000000-0000-0000-0000-000000000000'}}),
    JSON.stringify({schema:'aiml.publication-read-lease.v2',owner:{...self,namespace:'pid:[1]'}}),
    JSON.stringify({schema:'aiml.publication-read-lease.v2',owner:null}),
    String(process.pid),'{broken'
  ];
  for(const raw of rows)await fs.writeFile(path.join(dir,randomUUID()+'.lease'),raw);
  const ticket=await beginPublication(root,args);
  await assert.rejects(waitForPublicationReadersToDrain(root,{timeoutMs:20,pollMs:2}),/not_drained/);
  assert.equal((await fs.readdir(dir)).length,rows.length);
  assert.equal(readPublicationGuard(root).pending,true);
  await finishPublication(root,ticket);
}));

test('interrupted writer admission proves actual process death without releasing marker', {skip:process.platform!=='linux'}, async () => sandbox(async root => {
  const url=new URL('./runtime-publication-guard.js',import.meta.url).href;
  const code='const m=await import(process.argv[1]);await m.beginPublication(process.argv[2],JSON.parse(process.argv[3]));process.stdout.write("READY\\n");setInterval(()=>{},1000);';
  const child=spawn(process.execPath,['--input-type=module','-e',code,url,root,JSON.stringify(args)],{stdio:['ignore','pipe','pipe']});
  const closed=once(child,'close');
  try {
    await new Promise((resolve,reject)=>{
      let output='';
      const timer=setTimeout(()=>reject(Error('writer readiness timeout')),5000);
      child.stdout.on('data',chunk=>{output+=chunk;if(output.includes('READY')){clearTimeout(timer);resolve();}});
      child.once('error',error=>{clearTimeout(timer);reject(error);});
      child.once('exit',()=>{clearTimeout(timer);reject(Error('writer exited before readiness'));});
    });
    const before=await fs.readFile(publicationGuardFile(root));
    const live=inspectInterruptedPublication(root);
    assert.equal(live.state,'LIVE');
    assert.equal(live.ref,args.ref);
    assert.equal(live.manifestHash,args.manifestHash);
    child.kill('SIGKILL');
    const [,signal]=await closed;
    assert.equal(signal,'SIGKILL');
    const gone=inspectInterruptedPublication(root);
    assert.deepEqual(gone,{...live,state:'GONE'});
    assert.deepEqual(await fs.readFile(publicationGuardFile(root)),before);
    await assert.rejects(beginPublication(root,args),/existing_hold/);
    assert.throws(()=>acquirePublicationReadLease(root),/guard_active/);
  } finally {if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');await closed;}
}));

test('interrupted writer admission rejects legacy and invalid binding without mutation', async () => sandbox(async root => {
  assert.deepEqual(inspectInterruptedPublication(root),{state:'NONE'});
  const file=publicationGuardFile(root);
  await fs.mkdir(path.dirname(file),{recursive:true});
  for(const raw of ['{broken',JSON.stringify({schema:'aiml.runtime-publication-guard.v1',token:randomUUID(),...args,startedAt:new Date().toISOString()}),JSON.stringify({schema:'aiml.runtime-publication-guard.v1',token:randomUUID(),...args,ref:'main',owner:readLinuxProcessIdentity(process.pid),startedAt:new Date().toISOString()})]){
    await fs.writeFile(file,raw);
    assert.equal(inspectInterruptedPublication(root).state,'UNKNOWN');
    assert.equal(await fs.readFile(file,'utf8'),raw);
    assert.equal(readPublicationGuard(root).pending,true);
  }
}));

test('snapshot backup identity is bound before mutation and survives marker inspection', async () => sandbox(async root => {
  const backupName='.backup-'+args.day+'-'+process.pid+'-'+randomUUID();
  const ticket=await beginPublication(root,{...args,backupName});
  const raw=await fs.readFile(publicationGuardFile(root),'utf8');
  assert.equal(JSON.parse(raw).backupName,backupName);
  const proof=inspectInterruptedPublication(root);
  assert.equal(proof.backupName,backupName);
  assert.equal(proof.token,ticket.token);
  for(const bad of ['../other',backupName.replace(args.day,'2026-11-12'),backupName+'/nested',42]){
    await fs.writeFile(publicationGuardFile(root),JSON.stringify({...JSON.parse(raw),backupName:bad}));
    assert.deepEqual(inspectInterruptedPublication(root),{state:'UNKNOWN'});
    assert.equal(readPublicationGuard(root).pending,true);
  }
  await fs.writeFile(publicationGuardFile(root),raw);
  await finishPublication(root,ticket);
  for(const bad of ['../other',backupName+'/nested',backupName.replace(args.day,'2026-11-12'),42]){
    await assert.rejects(beginPublication(root,{...args,backupName:bad}),/backup_name_invalid/);
    assert.deepEqual(readPublicationGuard(root),{pending:false});
  }
  await assert.rejects(beginPublication(root,{...args,mode:'settlement',backupName}),/backup_name_invalid/);
}));

test('actual snapshot writer binds backup before promotion and cleans only after guard completion', async () => {
  const writer=await fs.readFile(new URL('../jobs/sync-deploy-snapshot-from-github.js',import.meta.url),'utf8');
  const begin=writer.indexOf('backupName: path.basename(backupDir)');
  const promote=writer.indexOf('await promoteDirectory(stageDayDir, targetDayDir, backupDir, { retainBackup: true });',begin);
  const activate=writer.indexOf('await activateImmutableGeneration(resolveDataPath(), immutableGeneration);',promote);
  const finish=writer.indexOf('await finishPublication(resolveDataPath(), publication);',activate);
  const cleanup=writer.indexOf('await fsp.rm(backupDir, { recursive: true, force: true }).catch(error => log("completed publication backup cleanup deferred"',finish);
  assert.ok(begin>=0 && begin<promote && promote<activate && activate<finish && finish<cleanup);
});

test('snapshot generation identity is recorded and malformed generation evidence stays HOLD', async () => sandbox(async root => {
  const generation=randomUUID().replaceAll('-','');
  const backupName='.backup-'+args.day+'-'+process.pid+'-'+randomUUID();
  const ticket=await beginPublication(root,{...args,backupName,generation});
  const file=publicationGuardFile(root);
  const raw=await fs.readFile(file,'utf8');
  assert.equal(JSON.parse(raw).generation,generation);
  assert.equal(inspectInterruptedPublication(root).generation,generation);
  for(const bad of ['../other','a'.repeat(31),'G'.repeat(32),42,{},[]]){
    await fs.writeFile(file,JSON.stringify({...JSON.parse(raw),generation:bad}));
    assert.deepEqual(inspectInterruptedPublication(root),{state:'UNKNOWN'});
    assert.equal(readPublicationGuard(root).pending,true);
  }
  await fs.writeFile(file,raw);
  await finishPublication(root,ticket);
  for(const bad of ['../other','a'.repeat(31),'G'.repeat(32),42,{},[]]){
    await assert.rejects(beginPublication(root,{...args,generation:bad}),/generation_invalid/);
    assert.deepEqual(readPublicationGuard(root),{pending:false});
  }
  await assert.rejects(beginPublication(root,{...args,mode:'settlement',generation}),/generation_invalid/);
}));

test('snapshot writer binds the exact prepared generation before promotion', async () => {
  const writer=await fs.readFile(new URL('../jobs/sync-deploy-snapshot-from-github.js',import.meta.url),'utf8');
  const prepared=writer.indexOf('const immutableGeneration = await prepareImmutableGeneration(');
  const marker=writer.indexOf('generation: immutableGeneration.generation',prepared);
  const promotion=writer.indexOf('await promoteDirectory(stageDayDir, targetDayDir, backupDir, { retainBackup: true });',marker);
  const activate=writer.indexOf('await activateImmutableGeneration(resolveDataPath(), immutableGeneration);',promotion);
  assert.ok(prepared>=0 && prepared<marker && marker<promotion && promotion<activate);
});

test('exclusive recovery succession survives real writer and recovery process death', {skip:process.platform!=='linux'}, async () => sandbox(async root => {
  const url=new URL('./runtime-publication-guard.js',import.meta.url).href;
  const bound={...args,backupName:'.backup-'+args.day+'-'+process.pid+'-'+randomUUID(),generation:randomUUID().replaceAll('-','')};
  const source='const m=await import(process.argv[1]);const root=process.argv[2];const input=JSON.parse(process.argv[3]);const t=process.argv[4]==="begin"?await m.beginPublication(root,input):await m.claimInterruptedSnapshot(root,input);console.log(JSON.stringify(t));setInterval(()=>{},1000);';
  const children=[];
  async function launch(input,mode){
    const child=spawn(process.execPath,['--input-type=module','-e',source,url,root,JSON.stringify(input),mode],{stdio:['ignore','pipe','pipe']});
    const closed=once(child,'close');children.push({child,closed});
    const ticket=await new Promise((resolve,reject)=>{
      let output='';let errors='';
      const timer=setTimeout(()=>reject(Error('recovery readiness timeout')),5000);
      child.stderr.on('data',c=>errors+=c);
      child.stdout.on('data',c=>{output+=c;if(output.includes('\n')){clearTimeout(timer);try{resolve(JSON.parse(output.trim()));}catch(e){reject(e);}}});
      child.once('error',e=>{clearTimeout(timer);reject(e);});
      child.once('exit',()=>{clearTimeout(timer);reject(Error('recovery child exited: '+errors));});
    });
    return {child,closed,ticket};
  }
  async function kill(p){p.child.kill('SIGKILL');assert.equal((await p.closed)[1],'SIGKILL');}
  try{
    const original=await launch(bound,'begin');
    const marker=await fs.readFile(publicationGuardFile(root));
    await assert.rejects(claimInterruptedSnapshot(root,inspectInterruptedPublication(root)),/claim_denied/);
    await kill(original);
    const dead=inspectInterruptedPublication(root);
    assert.equal(dead.state,'GONE');
    await assert.rejects(claimInterruptedSnapshot(root,{...dead,ref:'c'.repeat(40)}),/claim_denied/);
    const first=await launch(dead,'claim');
    assert.equal(inspectInterruptedPublication(root).ownerToken,first.ticket.ownerToken);
    assert.equal(inspectInterruptedPublication(root).state,'LIVE');
    await assert.rejects(claimInterruptedSnapshot(root,dead),/claim_denied/);
    await assert.rejects(finishPublication(root,original.ticket),/owner_mismatch/);
    await assert.rejects(finishPublication(root,first.ticket),/owner_mismatch/);
    assert.throws(()=>acquirePublicationReadLease(root),/guard_active/);
    await kill(first);
    const dead2=inspectInterruptedPublication(root);
    assert.equal(dead2.state,'GONE');
    const results=await Promise.allSettled([claimInterruptedSnapshot(root,dead2),claimInterruptedSnapshot(root,dead2)]);
    assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
    const ticket=results.find(x=>x.status==='fulfilled').value;
    assert.equal(inspectInterruptedPublication(root).ownerToken,ticket.ownerToken);
    assert.deepEqual(await fs.readFile(publicationGuardFile(root)),marker);
    await assert.rejects(finishPublication(root,first.ticket),/owner_mismatch/);
    await finishPublication(root,ticket);
    assert.deepEqual(readPublicationGuard(root),{pending:false});
    const next=await beginPublication(root,bound);
    assert.equal(inspectInterruptedPublication(root).ownerToken,next.token);
    await finishPublication(root,next);
  }finally{for(const p of children){if(p.child.exitCode===null&&p.child.signalCode===null)p.child.kill('SIGKILL');await p.closed;}}
}));


test('durable OPS records distinguish terminal receipt from uncertain interruption',async()=>sandbox(async root=>{
  const id='snapshot-sync:'+args.day+':'+randomUUID();
  const job={id,type:'snapshot-sync',dayKey:args.day,ref:args.ref,status:'queued',startedAt:new Date().toISOString(),finishedAt:null};
  assert.equal(readDurableOpsJob(root,id),null);
  persistOpsJob(root,job);
  assert.throws(()=>persistOpsJob(root,job),/EEXIST/);
  assert.equal(readDurableOpsJob(root,id).status,'interrupted');
  persistOpsJob(root,{...job,status:'running',pid:process.pid});
  assert.equal(readDurableOpsJob(root,id).error,'previous_process_outcome_unverified');
  const done={...job,status:'succeeded',finishedAt:new Date().toISOString(),exitCode:0,result:{ok:true}};
  persistOpsJob(root,done);
  assert.deepEqual(readDurableOpsJob(root,id),done);
  assert.throws(()=>persistOpsJob(root,{...done,exitCode:1}),/ops_record_invalid/);
  assert.deepEqual(readDurableOpsJob(root,id),done);
}));


test('snapshot recovery binds separate receipt to interrupted OPS without inventing original exit',async()=>sandbox(async root=>{
  const original={id:'original-'+randomUUID(),type:'snapshot-sync',dayKey:args.day,ref:args.ref,status:'queued',startedAt:'2026-08-06T01:00:00Z',finishedAt:null};
  const recovery={...original,id:'recovery-'+randomUUID(),startedAt:'2026-08-06T02:00:00Z'};
  persistOpsJob(root,original);
  persistOpsJob(root,recovery);
  const completed={...recovery,status:'succeeded',exitCode:0,finishedAt:'2026-08-06T02:01:00Z',
    result:{ok:true,schema:'ai-matchlab.snapshot-sync-result.v2',recovered:true,dayKey:args.day,ref:args.ref,manifestHash:'b'.repeat(64)}};
  assert.throws(()=>reconcileInterruptedSnapshotOps(root,completed),/completion_unbound/);
  persistOpsJob(root,completed);
  assert.deepEqual(reconcileInterruptedSnapshotOps(root,completed),[original.id]);
  const observed=readDurableOpsJob(root,original.id);
  assert.equal(observed.status,'interrupted');
  assert.equal(observed.finishedAt,null);
  assert.equal(observed.recovery.recoveryId,recovery.id);
  assert.deepEqual(reconcileInterruptedSnapshotOps(root,completed),[original.id]);
  assert.deepEqual(readDurableOpsJob(root,original.id),observed);
}));


test('SIGKILL at installed recovery hardlink is recoverable without accepting unrelated aliases',{skip:process.platform!=='linux',timeout:15000},async()=>sandbox(async root=>{
  const url=new URL('./runtime-publication-guard.js',import.meta.url).href;
  const input={...args,generation:randomUUID().replaceAll('-',''),backupName:'.backup-'+args.day+'-'+process.pid+'-'+randomUUID()};
  const original=spawn(process.execPath,['--input-type=module','-e',
    'const m=await import(process.argv[1]);await m.beginPublication(process.argv[2],JSON.parse(process.argv[3]));console.log("READY");setInterval(()=>{},1000);',url,root,JSON.stringify(input)],{stdio:['ignore','pipe','pipe']});
  const originalClosed=once(original,'close');
  try{
    await new Promise((resolve,reject)=>{
      let output='';const timer=setTimeout(()=>reject(Error('original timeout')),5000);
      original.stdout.on('data',c=>{output+=c;if(output.includes('READY')){clearTimeout(timer);resolve();}});
      original.once('error',e=>{clearTimeout(timer);reject(e);});
      original.once('exit',()=>{clearTimeout(timer);reject(Error('original premature exit'));});
    });
    original.kill('SIGKILL');assert.equal((await originalClosed)[1],'SIGKILL');
    const before=inspectInterruptedPublication(root);
    assert.equal(before.state,'GONE');
    const code='const fs=(await import("node:fs/promises")).default;const link=fs.link;fs.link=async(a,b)=>{await link(a,b);process.kill(process.pid,"SIGKILL");};const m=await import(process.argv[1]);await m.claimInterruptedSnapshot(process.argv[2],m.inspectInterruptedPublication(process.argv[2]));';
    const child=spawn(process.execPath,['--input-type=module','-e',code,url,root],{stdio:['ignore','pipe','pipe']});
    let stderr='';child.stderr.on('data',c=>stderr+=c);
    assert.equal((await once(child,'close'))[1],'SIGKILL',stderr);
    const after=inspectInterruptedPublication(root);
    assert.equal(after.state,'GONE');
    assert.notEqual(after.ownerToken,before.ownerToken);
    assert.equal(after.token,before.token);
    const dir=path.join(root,'.snapshot-sync','publication-claims',before.token);
    const claim=path.join(dir,before.ownerToken+'.json');
    const alias=path.join(dir,'.'+after.ownerToken+'.tmp');
    assert.equal((await fs.lstat(claim)).nlink,2);
    assert.equal((await fs.lstat(alias)).ino,(await fs.lstat(claim)).ino);
    // An arbitrary third link invalidates the proof, and a forged second
    // name is not accepted even if it has exactly the same bytes.
    const extra=path.join(dir,'unrelated');
    await fs.link(claim,extra);
    assert.equal(inspectInterruptedPublication(root).state,'UNKNOWN');
    await fs.unlink(extra);
    await fs.rename(alias,extra);
    assert.equal(inspectInterruptedPublication(root).state,'UNKNOWN');
    await fs.rename(extra,alias);
    assert.deepEqual(inspectInterruptedPublication(root),after);
    const ticket=await claimInterruptedSnapshot(root,after);
    assert.equal(inspectInterruptedPublication(root).state,'LIVE');
    assert.equal(readPublicationGuard(root).pending,true);
    await finishPublication(root,ticket);
    assert.equal(readPublicationGuard(root).pending,false);
  }finally{if(original.exitCode===null&&original.signalCode===null)original.kill('SIGKILL');await originalClosed;}
}));


test('auxiliary admission binds exact input and prior absence/bytes to exclusive marker without granting recovery',async()=>sandbox(async root=>{
  const ticket=await beginPublication(root,{...args,mode:'settlement'});
  const dir=path.join(root,'value-comparison');
  await fs.mkdir(dir,{recursive:true});
  await fs.writeFile(path.join(dir,args.day+'.json'),'old');
  const input={repo:'pierros1402/Ai-MatchLab-ultra-ui-new',ref:args.ref,day:args.day,mode:'settlement',
    inputs:{'value-comparison.json':Buffer.from('new')},
    priorFiles:['value-comparison/'+args.day+'.json','deploy-snapshots/'+args.day+'/runtime/value-comparison.json']};
  const receipt=await recordAuxiliaryPublicationAdmission(root,ticket,input);
  assert.equal(receipt.token,ticket.token);
  assert.equal(receipt.intended[0].bytes,3);
  assert.equal(receipt.prior[0].present,false);
  assert.equal(receipt.prior[1].present,true);
  assert.equal(receipt.prior[1].bytes,3);
  assert.notEqual(receipt.intended[0].sha256,receipt.prior[1].sha256);
  assert.equal(await fs.readFile(path.join(dir,args.day+'.json'),'utf8'),'old');
  assert.equal(readPublicationGuard(root).pending,true);
  await assert.rejects(recordAuxiliaryPublicationAdmission(root,ticket,input),/EEXIST/);
  await assert.rejects(recordAuxiliaryPublicationAdmission(root,ticket,{...input,ref:'c'.repeat(40)}),/marker_unbound/);
  await assert.rejects(claimInterruptedSnapshot(root,inspectInterruptedPublication(root)),/claim_denied/);
  await finishPublication(root,ticket);
}));


test('durable OPS transition requires prior admission and preserves immutable intent and terminal observation',async()=>sandbox(async root=>{
  const job={id:'transition-'+randomUUID(),type:'value-comparison-sync',dayKey:args.day,ref:args.ref,
    status:'queued',startedAt:'2026-08-06T01:00:00Z',finishedAt:null,command:'node',args:['--comparison-only'],cwd:root};
  const done={...job,status:'succeeded',exitCode:0,finishedAt:'2026-08-06T01:01:00Z',result:{ok:true}};
  assert.throws(()=>persistOpsJob(root,done),/ENOENT/);
  persistOpsJob(root,job);
  for(const changed of [{ref:'c'.repeat(40)},{type:'snapshot-sync'},{args:['--other']},{startedAt:'2026-08-06T00:00:00Z'}]){
    assert.throws(()=>persistOpsJob(root,{...job,status:'running',...changed}),/identity_changed/);
  }
  persistOpsJob(root,done);
  persistOpsJob(root,done);
  assert.throws(()=>persistOpsJob(root,{...done,status:'failed',exitCode:1}),/terminal_immutable/);
  assert.throws(()=>persistOpsJob(root,{...job,status:'running'}),/terminal_immutable/);
  assert.deepEqual(readDurableOpsJob(root,job.id),done);
}));
