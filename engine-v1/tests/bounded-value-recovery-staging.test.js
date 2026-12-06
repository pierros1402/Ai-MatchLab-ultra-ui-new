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
 const run=()=>spawnSync(process.execPath,[script],{cwd,env:{...process.env,DAY_KEY:day,RUNNER_TEMP:dir},encoding:'utf8'});
 const receipt=()=>JSON.parse(fs.readFileSync(path.join(dir,'bounded-recovery-write-set.json'),'utf8'));
 return {git,write,run,receipt,plan,planFile,cwd};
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
