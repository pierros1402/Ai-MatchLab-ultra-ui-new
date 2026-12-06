import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {coverageMatchesUniverse,reconcileUnifiedReadiness} from './reconcile-unified-readiness-day.js';

const day='2026-12-06',hash='a'.repeat(64),current={hash,count:1};
function setup({coverage=true,wrong=false,malformed=false,today=day,drift=false,unavailable=false}={}){
 const files=new Map(),calls=[];
 const cp=['value','_coverage-reports',day+'.json'].join('/');
 const pp=['value-unified',day,'public-plan.json'].join('/');
 const makeCoverage=()=>({ok:true,dayKey:day,source:{fixtureUniverse:{hash,count:1}},rows:[{canonicalId:'m'}]});
 if(coverage)files.set(cp,makeCoverage());
 if(wrong)files.get(cp).source.fixtureUniverse.hash='b'.repeat(64);
 const summary={fixtures:1,applicable:1,ready:0,insufficient:1,byReason:{missing_model_assessment:1}};
 const readiness={schema:'ai-matchlab.value-data-readiness.v1',date:day,fixtureUniverse:{hash},complete:false,summary,rows:[{canonicalId:'m',status:'INSUFFICIENT_DATA',reasons:['missing_model_assessment']}]};
 const json=JSON.stringify(readiness);
 const plan={date:day,count:1,dataReadiness:{complete:false,...summary}};
 let checks=0;
 const deps={today,universe:()=>{checks++;return drift&&checks>1?{...current,hash:'b'.repeat(64)}:current;},
 read:(...parts)=>{const key=parts.join('/');if(malformed&&key===cp&&!calls.includes('coverage'))throw new SyntaxError('invalid JSON');if(!files.has(key))throw Object.assign(Error('missing'),{code:'ENOENT'});return files.get(key);},
 buildCoverage:async()=>{calls.push('coverage');files.set(cp,makeCoverage());},
 buildComparison:(d,options)=>{assert.equal(options.write,false);calls.push('comparison');return {ok:true,date:day,dataReadiness:readiness,readinessEvidence:{date:day,fixtureUniverseHash:hash,json,sha256:createHash('sha256').update(json).digest('hex')},unifiedPlan:{count:1}};},
 refreshProjection:(d,options)=>{assert.equal(options.readiness,readiness);calls.push('projection');files.set(pp,plan);return {status:unavailable?'NOT_AVAILABLE':'AVAILABLE'};},
 validateProjection:p=>p,persist:(parts,body)=>{calls.push('persist');files.set(parts.join('/'),body);}
 };
 return {deps,calls,files};
}
for(const [name,opts,expected] of [
 ['existing coverage',{},false],['missing coverage',{coverage:false},true],['wrong universe',{wrong:true},true],['malformed JSON',{malformed:true},true]
])test(name+' reconciles partial readiness',async()=>{const {deps,calls}=setup(opts);const r=await reconcileUnifiedReadiness(day,deps);assert.equal(r.ready,0);assert.equal(r.complete,false);assert.equal(calls.includes('coverage'),expected);assert.equal(calls.filter(c=>c==='persist').length,2);});
for(const [name,opts] of [
 ['historical missing coverage',{coverage:false,today:'2026-12-07'}],['universe drift',{drift:true}],['unavailable projection',{unavailable:true}]
])test(name+' rejects before coordinator persistence',async()=>{const {deps,calls}=setup(opts);await assert.rejects(reconcileUnifiedReadiness(day,deps));assert.equal(calls.includes('persist'),false);});
test('coverage rejects duplicate row identities',()=>assert.equal(coverageMatchesUniverse({ok:true,dayKey:day,source:{fixtureUniverse:current},rows:[{canonicalId:'m'},{matchId:'m'}]},day,current),false));
