import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {computeDeploySnapshotManifestHash,canonicalBufferSha256} from '../engine-v1/core/deploy-snapshot-release-contract.js';
const source=fileURLToPath(new URL('../',import.meta.url));
test('private Git cross-cycle publication: failed transport, fresh checkout, lost ACK, durable closure, no replay',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'bounded-publication-'));
 try{
 const remote=path.join(root,'remote.git'), writer=path.join(root,'writer'), bin=path.join(root,'bin');
 const day='2026-12-09',active='2026-12-10',calls=path.join(root,'calls'),served=path.join(root,'served');
 const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 const write=(p,s)=>{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,s);};
 git(root,'init','--bare',remote);fs.mkdirSync(writer);git(writer,'init','-b','main');
 const configure=c=>{git(c,'config','user.name','qualification');git(c,'config','user.email','qualification@invalid');};
 configure(writer);
 for(const p of ['tools/bounded-publication-intent.mjs','tools/retry-bounded-value-publication.sh','tools/resume-bounded-publications.sh','engine-v1/core/deploy-snapshot-release-contract.js'])write(path.join(writer,p),fs.readFileSync(path.join(source,p)));
 write(path.join(writer,'engine-v1/package.json'),'{"type":"module"}');
 const dir='data/deploy-snapshots/'+day+'/';
 const m={ok:true,date:day,version:'deploy-snapshot-v2',generatedAt:day+'T12:00:00Z',counts:{details:0},details:[],fileHashes:{}};
 for(const n of ['fixtures.json','value.json']){const b=Buffer.from('{}');write(path.join(writer,dir,n),b);m.fileHashes[n]=canonicalBufferSha256(b);}
 m.hash=computeDeploySnapshotManifestHash(m);
 write(path.join(writer,dir,'manifest.json'),JSON.stringify(m));
 write(path.join(writer,'data/deploy-snapshots/latest.json'),JSON.stringify({ok:true,date:active}));
 // Only external side effects are substituted. The real driver, intent CLI,
 // verification client, commit and push run in distinct disposable processes.
 write(path.join(writer,'tools/sync-public-snapshot.sh'),`#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$2" >> "$TEST_CALLS"
if [[ "$TEST_MODE" == unavailable ]]; then exit 1; fi
printf '%s' "$2" > "$TEST_SERVED"
if [[ "$TEST_MODE" == crash ]]; then
  test "$TEST_DRIVER_PID" -gt 1
  kill -KILL "$TEST_DRIVER_PID"
fi
exit 1
`);
 write(path.join(bin,'curl'),`#!/usr/bin/env bash
set -euo pipefail
case "\${@: -1}" in
 */health) echo '{"ok":true}' ;;
 */deploy-snapshot?date=*)
  test -s "$TEST_SERVED"
  printf '{"ok":true,"date":"%s","manifest":{"hash":"%s"},"runtimeGeneration":{"generation":"fixture","ref":"%s"}}\\n' "$TEST_DAY" "$TEST_HASH" "$(cat "$TEST_SERVED")" ;;
 *) exit 99 ;;
esac
`);
 write(path.join(bin,'sleep'),'#!/bin/sh\nexit 0\n');
 fs.chmodSync(path.join(bin,'curl'),0o755);fs.chmodSync(path.join(bin,'sleep'),0o755);
 git(writer,'add','.');git(writer,'commit','-m','baseline');git(writer,'remote','add','origin',remote);
 execFileSync(process.execPath,['tools/bounded-publication-intent.mjs','record',day],{cwd:writer});
 git(writer,'commit','-m','repair and pending');git(writer,'push','origin','HEAD:main');
 const initialPending=git(writer,'rev-parse','HEAD');
 // Advance main in a distinct writer before resuming the pending publication.
 git(writer,'commit','--allow-empty','-m','independent remote advancement');
 git(writer,'push','origin','HEAD:main');
 const pending=git(writer,'rev-parse','HEAD');
 // The private remote is updated by real Git; only the client return status
 // is substituted to simulate an acknowledgement lost after the push.
 const realGit=execFileSync('which',['git'],{encoding:'utf8'}).trim();
 write(path.join(bin,'git'),`#!/usr/bin/env bash
 set -euo pipefail
 if [[ "\${1:-}" == push && "\${TEST_PUSH_ACK:-}" == lost ]]; then
   "$TEST_REAL_GIT" "$@"
   exit 1
 fi
 exec "$TEST_REAL_GIT" "$@"
 `);
 fs.chmodSync(path.join(bin,'git'),0o755);
 assert.notEqual(pending,initialPending);
 const clone=n=>{const c=path.join(root,n);git(root,'clone','-b','main',remote,c);configure(c);return c;};
 const run=(c,mode,pushAck='normal')=>spawnSync('bash',['-c','export TEST_DRIVER_PID=$BASHPID; exec bash tools/resume-bounded-publications.sh'],{cwd:c,encoding:'utf8',timeout:60000,env:{...process.env,GITHUB_REF:'refs/heads/main',ENGINE_BASE:'https://qualification.invalid',PATH:bin+path.delimiter+process.env.PATH,TEST_MODE:mode,TEST_PUSH_ACK:pushAck,TEST_REAL_GIT:realGit,TEST_CALLS:calls,TEST_SERVED:served,TEST_DAY:day,TEST_HASH:m.hash}});
 const count=()=>fs.readFileSync(calls,'utf8').trim().split('\n').filter(Boolean).length;
 let c=clone('cycle1'),result=run(c,'unavailable');
 assert.equal(result.status,1,result.stdout+result.stderr);assert.equal(count(),2);
 assert.equal(git(root,'--git-dir='+remote,'rev-parse','main'),pending);
 fs.rmSync(c,{recursive:true,force:true});
 c=clone('crashed-cycle');result=run(c,'crash');
 assert.equal(result.signal,'SIGKILL',result.stdout+result.stderr);
 assert.equal(result.status,null);
 assert.equal(fs.readFileSync(served,'utf8'),pending);
 assert.equal(JSON.parse(fs.readFileSync(path.join(c,'data/bounded-publication-intents',day+'.json'))).state,'PENDING');
 assert.equal(count(),3);
 assert.equal(git(root,'--git-dir='+remote,'rev-parse','main'),pending);
 fs.rmSync(c,{recursive:true,force:true});
 c=clone('cycle2');result=run(c,'lostack','lost');
 assert.match(result.stderr,/PUBLICATION_RECEIPT_PUSH_UNCERTAIN/);
 assert.equal(result.status,0,result.stdout+result.stderr);assert.equal(count(),3);
 const receipt=JSON.parse(fs.readFileSync(path.join(c,'data/bounded-publication-intents',day+'.json')));
 assert.equal(receipt.state,'COMPLETED');assert.equal(receipt.verifiedRef,pending);assert.equal(receipt.manifestHash,m.hash);
 const closed=git(c,'rev-parse','HEAD');assert.notEqual(closed,pending);
 assert.equal(git(c,'diff','--name-only',pending,closed),'data/bounded-publication-intents/'+day+'.json');
 assert.equal(git(root,'--git-dir='+remote,'rev-parse','main'),closed);
 fs.rmSync(c,{recursive:true,force:true});
 c=clone('cycle3');result=run(c,'lostack');assert.equal(result.status,0,result.stdout+result.stderr);assert.equal(count(),3);assert.equal(git(c,'rev-parse','HEAD'),closed);
 // A syntactically valid forged receipt must not suppress a pending day.
 const receiptPath='data/bounded-publication-intents/'+day+'.json';
 const original=JSON.parse(fs.readFileSync(path.join(c,receiptPath)));
 for(const [name,mutate] of [
  ['release hash',p=>({...p,manifestHash:'f'.repeat(64),generatedAt:day+'T13:00:00Z'})],
  ['intent source',p=>({...p,intent:{...p.intent,sourceSha:initialPending}})]
 ]){
  write(path.join(c,receiptPath),JSON.stringify(mutate(original)));
  git(c,'add',receiptPath);git(c,'commit','-m','corrupt receipt '+name);
  const check=spawnSync(process.execPath,['tools/bounded-publication-intent.mjs','list'],{cwd:c,encoding:'utf8'});
  assert.notEqual(check.status,0,name);
  assert.match(check.stderr,/publication_receipt_(intent|release)_binding_mismatch/);
  git(c,'reset','--hard',closed);
 }
 assert.equal(git(root,'--git-dir='+remote,'rev-parse','main'),closed);
 assert.equal(count(),3);
 console.log(JSON.stringify({status:'PASS_PRIVATE_GIT_CROSS_CYCLE',cycles:4,failedCalls:2,crashAfterExternalWrite:true,lostAckCalls:1,replayCalls:0,remoteAdvancement:true,lostGitPushAckRecovered:true,forgedReceiptsRejected:2,productionWrites:0}));
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
