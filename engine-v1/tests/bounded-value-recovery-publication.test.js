import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
const script=fileURLToPath(new URL('../../tools/retry-bounded-value-publication.sh',import.meta.url));
const sha='a'.repeat(40);
function setup(t,{failures=0,stale=false,drift=false}={}){
 const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'bounded-publish-'));
 t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
 const bin=path.join(cwd,'bin');fs.mkdirSync(bin);fs.mkdirSync(path.join(cwd,'tools'));
 const write=(p,s)=>fs.writeFileSync(path.join(cwd,p),s,{mode:0o755});
 write('bin/git','#!/bin/bash\nif [[ "$1" == rev-parse ]]; then echo "$TEST_SHA"; elif [[ "$1" == ls-remote ]]; then if [[ "$STALE" == 1 || ( "$DRIFT" == 1 && -f calls ) ]]; then printf "%s\\trefs/heads/main\\n" "'+'b'.repeat(40)+'"; else printf "%s\\trefs/heads/main\\n" "$TEST_SHA"; fi; else exit 99; fi\n');
 write('bin/sleep','#!/bin/bash\nexit 0\n');
 write('tools/sync-public-snapshot.sh','#!/bin/bash\nset -eu\n[[ "$1" == 2026-12-06 && "$2" == "$TEST_SHA" ]]\necho sync >> calls\nn=$(wc -l < calls)\n[[ "$n" -gt "$FAILURES" ]]\n');
 const run=(ref=sha)=>spawnSync('bash',[script,'2026-12-06',ref],{cwd,encoding:'utf8',env:{...process.env,PATH:bin+path.delimiter+process.env.PATH,TEST_SHA:sha,FAILURES:String(failures),STALE:stale?'1':'0',DRIFT:drift?'1':'0'}});
 const calls=()=>fs.existsSync(path.join(cwd,'calls'))?fs.readFileSync(path.join(cwd,'calls'),'utf8').trim().split('\n').length:0;
 return {run,calls};
}
test('publication succeeds once without unnecessary repeat',t=>{const s=setup(t);assert.equal(s.run().status,0);assert.equal(s.calls(),1);});
test('failed publication retries only sync and succeeds',t=>{const s=setup(t,{failures:1});const r=s.run();assert.equal(r.status,0,r.stderr);assert.equal(s.calls(),2);assert.match(r.stdout,/BOUNDED_PUBLICATION_VERIFIED=true/);});
test('publication retry budget exhausted fails closed',t=>{const s=setup(t,{failures:2});assert.notEqual(s.run().status,0);assert.equal(s.calls(),2);});
test('stale main prevents publication',t=>{const s=setup(t,{stale:true});assert.notEqual(s.run().status,0);assert.equal(s.calls(),0);});
test('main drift between attempts prevents second publication',t=>{const s=setup(t,{failures:1,drift:true});assert.notEqual(s.run().status,0);assert.equal(s.calls(),1);});
test('invalid ref cannot invoke sync',t=>{const s=setup(t);assert.notEqual(s.run('main').status,0);assert.equal(s.calls(),0);});
