import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {qualifyPlanCInterruptedEquivalence} from './daily-resume-plan-c-equivalence.mjs';
import {planCPredictionSetHash,planCPredictionSignature} from '../value/plan-c-shadow-export.js';
function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'aiml-real-equivalence-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const predictionRoot=path.join(root,'bundle'),truthRoot=path.join(root,'truth');
  const write=(file,payload)=>{fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,JSON.stringify(payload));};
  const prediction={schema:'ai-matchlab.plan-c-shadow-prediction.v1.2',
    canonicalFixtureId:'cid_test1_home_away_20260827',day:'2026-08-27',
    kickoffUtc:'2026-08-27T19:00:00.000Z',snapshotRetrievedAt:'2026-08-24T08:00:00.000Z',
    predictionCreatedAt:'2026-08-26T09:00:00.000Z',identityCategory:'both',eloApplied:true,
    baseline:{lambdaHome:1.4,lambdaAway:1.2,pOver25:0.51},
    adjusted:{lambdaHome:1.5,lambdaAway:1.1,pOver25:0.57},planCPick:true};
  prediction.predictionSignature=planCPredictionSignature(prediction);
  const predictions=[{canonicalFixtureId:prediction.canonicalFixtureId,
    relativePath:'predictions/one.json',predictionSignature:prediction.predictionSignature,planCPick:true}];
  write(path.join(predictionRoot,'MANIFEST.json'),{predictionSetHash:planCPredictionSetHash(predictions)});
  write(path.join(predictionRoot,'PREDICTION_INDEX.json'),{accounting:{total:1},predictions});
  write(path.join(predictionRoot,'predictions/one.json'),prediction);
  write(path.join(truthRoot,'2026-08-27/test.1.json'),{fixtures:[{
    canonicalId:prediction.canonicalFixtureId,status:'FT',scoreHome:2,scoreAway:1}]});
  return {predictionRoot,truthRoot,dayKey:'2026-08-27',producerCommit:'a'.repeat(40),
    generatedAt:'2026-08-27T23:00:00.000Z',parent:root};
}
test('real Plan C builders resume after interruption with byte-exact baseline parity',async t=>{
  const result=await qualifyPlanCInterruptedEquivalence(fixture(t));
  assert.equal(result.recovery.restoredStages,1);
  assert.equal(result.recovery.executedStages,2);
  assert.equal(result.recovery.resumedFrom,'plan-c-settlement');
  assert.equal(Object.keys(result.hashes).length,3);
  assert.equal(result.frozenProducerSkipped,true);
  assert.equal(result.partialStageOutputDiscarded,true);
  assert.equal(result.fullDailyQualified,false);
  assert.equal(result.productionResumeAuthorized,false);
});
test('real producer rejects corrupted frozen predictions before qualification',async t=>{
  const options=fixture(t),file=path.join(options.predictionRoot,'predictions/one.json');
  const row=JSON.parse(fs.readFileSync(file));row.adjusted.pOver25=0.99;
  fs.writeFileSync(file,JSON.stringify(row));
  await assert.rejects(qualifyPlanCInterruptedEquivalence(options),/prediction_signature_mismatch/);
});
