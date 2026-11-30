// Bounded real-producer qualification; does not certify the full Daily DAG.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {runFreshRunnerSandboxDAG} from './daily-resume-fresh-runner-sandbox.mjs';
import {digest} from './daily-resume-contract.mjs';
import {buildPlanCShadowDayArtifact} from '../jobs/build-plan-c-shadow-day.js';
import {settlePlanCShadow} from '../jobs/settle-plan-c-shadow.js';

export async function qualifyPlanCInterruptedEquivalence({predictionRoot,truthRoot,dayKey,
  producerCommit,generatedAt,parent=os.tmpdir()}) {
  if(!Number.isFinite(Date.parse(generatedAt)))throw Error('equivalence_clock_required');
  const base=fs.mkdtempSync(path.join(parent,'aiml-real-plan-c-'));
  try {
    fs.mkdirSync(path.join(base,'scratch'));
    const seed=path.join(base,'seed');fs.mkdirSync(seed);
    fs.cpSync(predictionRoot,path.join(seed,'predictions'),{recursive:true});
    fs.cpSync(truthRoot,path.join(seed,'truth'),{recursive:true});
    const inputs=[];
    function scan(dir,rel='') {
      for(const name of fs.readdirSync(dir).sort()) {
        const file=path.join(dir,name),next=rel?rel+'/'+name:name,stat=fs.lstatSync(file);
        if(stat.isSymbolicLink())throw Error('equivalence_symlink_denied');
        if(stat.isDirectory())scan(file,next);
        else if(stat.isFile())inputs.push(next);
        else throw Error('equivalence_special_file_denied');
      }
    }
    scan(seed);
    const stages=[
      {id:'plan-c-frozen-view',dependsOn:[],inputs,outputs:['frozen-view.json'],reuseClass:'frozen'},
      {id:'plan-c-settlement',dependsOn:['plan-c-frozen-view'],inputs:[...inputs,'frozen-view.json'],
        outputs:['settlement.json'],reuseClass:'mutable'},
      {id:'plan-c-day',dependsOn:['plan-c-settlement'],inputs:[...inputs,'settlement.json'],
        outputs:['day.json'],reuseClass:'derived'}
    ];
    const contractSha256=digest(Buffer.from(JSON.stringify({stages,dayKey,generatedAt})));
    function runner(name) {
      const root=path.join(base,name),store=path.join(base,name+'-store');
      fs.cpSync(seed,root,{recursive:true});fs.mkdirSync(store);
      return {root,store,binding:{root,dayKey,producerCommit,contractSha256}};
    }
    const invocations={};
    const execute=r=>async stage=>{
      invocations[stage.id]=(invocations[stage.id]||0)+1;
      const options={dayKey,predictionRoot:path.join(r.root,'predictions'),generatedAt};
      let payload;
      if(stage.id==='plan-c-frozen-view')payload=buildPlanCShadowDayArtifact(options);
      else if(stage.id==='plan-c-settlement') {
        const frozen=JSON.parse(fs.readFileSync(path.join(r.root,'frozen-view.json')));
        if(frozen.dayKey!==dayKey && frozen.date!==dayKey)throw Error('equivalence_frozen_day_mismatch');
        settlePlanCShadow({...options,truthRoot:path.join(r.root,'truth'),
          outputFile:path.join(r.root,'settlement.json'),auditFile:path.join(r.root,'settlement-audit.json')});
        return {ok:true};
      } else payload=buildPlanCShadowDayArtifact({...options,
        settlementReport:JSON.parse(fs.readFileSync(path.join(r.root,'settlement.json')))});
      fs.writeFileSync(path.join(r.root,stage.outputs[0]),JSON.stringify(payload));
      return {ok:true};
    };
    const run=(r,previousCheckpoints={},runStage=execute(r))=>runFreshRunnerSandboxDAG({stages,
      binding:r.binding,storeRoot:r.store,sandboxRoot:base,sandboxAuthorized:true,previousCheckpoints,runStage});
    const baseline=runner('baseline');let start=performance.now();await run(baseline);
    const baselineMs=performance.now()-start;
    const interrupted=runner('interrupted');
    try {await run(interrupted,{},async stage=>{
      if(stage.id==='plan-c-settlement') {
        // Simulate process loss after real output writes but before durable
        // checkpoint completion. These uncommitted bytes must never transfer.
        await execute(interrupted)(stage);
        fs.writeFileSync(path.join(interrupted.root,'settlement.json'),'interrupted-partial-write');
        throw Error('injected_real_plan_c_interruption');
      }
      return execute(interrupted)(stage);
    });throw Error('equivalence_interruption_not_observed');}
    catch(error) {if(error.message!=='injected_real_plan_c_interruption')throw error;}
    const folder=path.join(interrupted.store,dayKey,'plan-c-frozen-view');
    const evidence=fs.readdirSync(folder).filter(x=>/^[a-f0-9]{64}$/.test(x));
    if(evidence.length!==1)throw Error('equivalence_archive_ambiguous');
    const cp=JSON.parse(fs.readFileSync(path.join(folder,evidence[0],'manifest.json')));
    const resumed=runner('resumed');fs.cpSync(interrupted.store,resumed.store,{recursive:true});
    const before=invocations['plan-c-frozen-view'];start=performance.now();
    const recovery=await run(resumed,{'plan-c-frozen-view':cp});
    const resumeMs=performance.now()-start;
    if(invocations['plan-c-frozen-view']!==before)throw Error('equivalence_frozen_producer_reran');
    const hashes={};
    for(const file of ['frozen-view.json','settlement.json','day.json']) {
      const a=fs.readFileSync(path.join(baseline.root,file)),b=fs.readFileSync(path.join(resumed.root,file));
      if(!a.equals(b))throw Error('equivalence_byte_parity_failed:'+file);
      hashes[file]=digest(a);
    }
    return {schema:'ai-matchlab.real-plan-c-interrupted-equivalence.v1',dayKey,producerCommit,
      recovery,hashes,baselineMs,resumeMs,measuredSavedMs:baselineMs-resumeMs,
      frozenProducerSkipped:true,partialStageOutputDiscarded:true,sourceCompatibilityVerified:false,
      fullDailyQualified:false,productionResumeAuthorized:false,
      publicationAuthorized:false};
  } finally {fs.rmSync(base,{recursive:true,force:true});}
}
