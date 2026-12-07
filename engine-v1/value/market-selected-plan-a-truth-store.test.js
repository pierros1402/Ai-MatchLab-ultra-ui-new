import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadMarketSelectedPlanATruth } from './market-selected-plan-a-truth-store.js';
const day='2026-12-07',id='cid_test_20261207';
function repo(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'plan-a-truth-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
 git('init','-q');git('config','user.name','Test');git('config','user.email','test@example.invalid');git('config','core.autocrlf','false');git('config','commit.gpgsign','false');
 const write=(file,value)=>{const target=path.join(root,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,JSON.stringify(value)+'\n');};
 const canonical='data/canonical-fixtures/'+day+'/test.1.json',final='data/final-results/'+day+'/'+id+'.json';
 const fixture={canonicalId:id,dayKey:day,status:'FT',scoreHome:2,scoreAway:1};
 const envelope={dayKey:day,count:1,fixtures:[fixture]};
 const result={schema:'ai-matchlab.verified-final-result.v1',matchId:id,date:day,dayKey:day,verifiedFinalTruth:true,homeScore:2,awayScore:1};
 write(canonical,envelope);write(final,result);
 write('data/deploy-snapshots/'+day+'/fixtures.json',{fixtures:[{...fixture,scoreHome:99}]});
 const commit=()=>{git('add','.');git('commit','-qm','truth');return git('rev-parse','HEAD');};
 return {root,write,commit,canonical,final,envelope,result,head:commit()};
}
test('exact committed authoritative stores ignore runtime and deployment data',t=>{
 const x=repo(t);x.write(x.final,{...x.result,homeScore:99});
 const a=loadMarketSelectedPlanATruth({repoRoot:x.root,head:x.head,day});
 assert.equal(a.canonicalFixtures[0].scoreHome,2);assert.equal(a.verifiedResults[0].homeScore,2);assert.equal(a.files.length,2);
 assert.equal(a.sourceSignature,loadMarketSelectedPlanATruth({repoRoot:x.root,head:x.head,day}).sourceSignature);
});
test('wrong day, malformed counts and final identity mismatch fail closed',t=>{
 const x=repo(t);
 for(const [file,row,error] of [[x.canonical,{...x.envelope,count:2},/canonical_envelope_invalid/],[x.canonical,{...x.envelope,dayKey:'2026-12-06'},/canonical_envelope_invalid/],[x.final,{...x.result,matchId:'cid_other'},/final_envelope_invalid/]]){
 x.write(x.canonical,x.envelope);x.write(x.final,x.result);x.write(file,row);
 assert.throws(()=>loadMarketSelectedPlanATruth({repoRoot:x.root,head:x.commit(),day}),error);
 }
});
