import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync,spawnSync} from 'node:child_process';
const script=fileURLToPath(new URL('../../tools/stage-bounded-value-recovery.mjs',import.meta.url));
const day='2026-12-06',root='data/deploy-snapshots/'+day+'/',id='cid_test_1';
function sandbox(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bounded-recovery-git-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const cwd=path.join(dir,'repo');fs.mkdirSync(cwd);
 const git=args=>execFileSync('git',args,{cwd,encoding:'utf8'}).trim();
 const write=(p,v='new')=>{const f=path.join(cwd,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,v);};
 git(['init','-q']);git(['config','user.name','test']);git(['config','user.email','test@invalid']);
 write('.gitignore','data/details/\n');write(root+'manifest.json','old');write(root+'value.json','frozen');write(root+'fixtures.json','truth');
 git(['add','.']);git(['commit','-qm','baseline']);
 const plan={schema:'ai-matchlab.value-data-recovery.v1',dayKey:day,apply:false,status:'DRY_RUN',plan:{status:'REPAIRABLE',fixtureIds:[id]},assessmentCandidates:[id]};
 const planFile=path.join(dir,'bounded-recovery-admitted-plan.json');
 fs.writeFileSync(planFile,JSON.stringify(plan));
 const run=(event='pull_request')=>spawnSync(process.execPath,[script],{cwd,env:{...process.env,GITHUB_EVENT_NAME:event,DAY_KEY:day,RUNNER_TEMP:dir},encoding:'utf8'});
 const receipt=()=>JSON.parse(fs.readFileSync(path.join(dir,'bounded-recovery-write-set.json'),'utf8'));
 return {git,write,run,receipt,plan,planFile,cwd,dir};
}
test('real Git staging exactly separates publication and ignored custody',t=>{
 const s=sandbox(t);s.write(root+'manifest.json');s.write(root+'details/'+id+'.json');s.write('data/details/'+day+'/'+id+'.json');s.write('data/odds-memory/'+id+'.json');
 const r=s.run();assert.equal(r.status,0,r.stderr);
 const expected=[root+'manifest.json',root+'details/'+id+'.json','data/odds-memory/'+id+'.json'].sort();
 assert.deepEqual(s.git(['diff','--cached','--name-only']).split('\n').sort(),expected);
 assert.deepEqual(s.receipt().publish,expected);assert.deepEqual(s.receipt().custody,['data/details/'+day+'/'+id+'.json']);
});
for(const [name,mutate] of [
 ['frozen value',s=>s.write(root+'value.json')],
 ['fixture truth',s=>s.write(root+'fixtures.json')],
 ['wrong fixture',s=>s.write(root+'details/cid_other.json')],
 ['ignored unrelated data',s=>s.write('data/details/'+day+'/cid_other.json')],
 ['deletion',s=>fs.unlinkSync(path.join(s.cwd,root+'manifest.json'))],
 ['unrelated code',s=>s.write('unexpected.js')],
 ['preexisting stage',s=>{s.write(root+'manifest.json');s.git(['add',root+'manifest.json']);}]
])test('real Git rejects '+name,t=>{
 const s=sandbox(t);s.write(root+'details/'+id+'.json');mutate(s);
 const before=s.git(['diff','--cached','--name-only']);
 assert.notEqual(s.run().status,0);assert.equal(s.git(['diff','--cached','--name-only']),before);
});
test('blocked plan is rejected before staging',t=>{
 const s=sandbox(t);s.plan.plan.status='BLOCKED';fs.writeFileSync(s.planFile,JSON.stringify(s.plan));s.write(root+'manifest.json');
 assert.notEqual(s.run().status,0);assert.equal(s.git(['diff','--cached','--name-only']),'');
});

const ledgerPath='data/bounded-value-recovery-attempts/'+day+'.json';
function automaticFixture(s){
 const admission={eligible:true,dayKey:day,runId:123,runAttempt:2,sourceSha:'a'.repeat(40)};
 const entry={runId:123,runAttempt:2,sourceSha:admission.sourceSha,state:'REPAIR_COMMITTED'};
 fs.writeFileSync(path.join(s.dir,'bounded-recovery-trigger.json'),JSON.stringify(admission));
 return {schema:'ai-matchlab.bounded-recovery-attempt.v1',dayKey:day,attempts:[entry]};
}
test('automatic staging includes exact attempt ledger and repair in one Git tree',t=>{
 const s=sandbox(t);const ledger=automaticFixture(s);
 s.write(ledgerPath,JSON.stringify(ledger));s.write(root+'manifest.json');
 const result=s.run('workflow_run');assert.equal(result.status,0,result.stderr);
 assert.deepEqual(s.receipt().publish,[ledgerPath,root+'manifest.json'].sort());
 s.git(['commit','-qm','atomic repair']);
 assert.deepEqual(JSON.parse(s.git(['show','HEAD:'+ledgerPath])),ledger);
 assert.equal(s.git(['show','HEAD:'+root+'manifest.json']),'new');
});
for(const [name,mutate] of [
 ['missing ledger',()=>{}],
 ['altered source',(s,l)=>{l.attempts[0].sourceSha='b'.repeat(40);s.write(ledgerPath,JSON.stringify(l));}],
 ['extra attempt',(s,l)=>{l.attempts.push({...l.attempts[0],runId:456});s.write(ledgerPath,JSON.stringify(l));}],
 ['wrong day',(s,l)=>{l.dayKey='2026-12-05';s.write(ledgerPath,JSON.stringify(l));}]
])test('automatic staging rejects '+name,t=>{
 const s=sandbox(t);const ledger=automaticFixture(s);mutate(s,ledger);s.write(root+'manifest.json');
 assert.notEqual(s.run('workflow_run').status,0);assert.equal(s.git(['diff','--cached','--name-only']),'');
});
test('manual recovery cannot write automatic ledger',t=>{
 const s=sandbox(t);s.write(ledgerPath,JSON.stringify(automaticFixture(s)));
 assert.notEqual(s.run().status,0);assert.equal(s.git(['diff','--cached','--name-only']),'');
});
test('automatic append preserves existing committed attempts exactly',t=>{
 const s=sandbox(t);const ledger=automaticFixture(s);
 const prior={...ledger.attempts[0],runId:122};
 s.write(ledgerPath,JSON.stringify({...ledger,attempts:[prior]}));s.git(['add',ledgerPath]);s.git(['commit','-qm','prior receipt']);
 s.write(ledgerPath,JSON.stringify({...ledger,attempts:[prior,...ledger.attempts]}));
 const result=s.run('workflow_run');assert.equal(result.status,0,result.stderr);
 assert.deepEqual(s.receipt().publish,[ledgerPath]);
});
test('automatic staging rejects rewriting prior attempts',t=>{
 const s=sandbox(t);const ledger=automaticFixture(s);
 const prior={...ledger.attempts[0],runId:122};
 s.write(ledgerPath,JSON.stringify({...ledger,attempts:[prior]}));s.git(['add',ledgerPath]);s.git(['commit','-qm','prior receipt']);
 s.write(ledgerPath,JSON.stringify(ledger));
 assert.notEqual(s.run('workflow_run').status,0);assert.equal(s.git(['diff','--cached','--name-only']),'');
});
