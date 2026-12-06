import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {auditStage20ObserverWiring} from "./daily-resume-stage20-observer-wiring.mjs";
const source=fs.readFileSync(".github/workflows/daily-deploy-snapshot.yml","utf8");
const pre="Shadow read-only Stage20 pre-cycle data inventory (default OFF)";
const post="Shadow read-only Stage20 post-cycle data inventory (default OFF)";
test("exact default OFF Stage20 pre-cycle and post-cycle observer boundaries",()=>{
  const r=auditStage20ObserverWiring(source);
  assert.equal(r.defaultOff,true);
  assert.equal(r.productionResumeAuthorized,false);
  assert.equal(r.publicationAuthorized,false);
  assert.deepEqual(r.boundaryOrder,["pre","cycle","failed-cycle-diagnostic","failure-summary","post","existing-shadow-capture"]);
});
test("moving pre observer after Daily is denied",()=>{
  const broken=source.replace("      - name: "+pre,"      - name: MOVED_PRE")
    .replace("      - name: "+post,"      - name: "+pre)
    .replace("      - name: MOVED_PRE","      - name: "+post);
  assert.throws(()=>auditStage20ObserverWiring(broken),/stage20_observer_wrong_boundary_order/);
});
test("unconditional pre-capture activation denied",()=>{
  assert.throws(()=>auditStage20ObserverWiring(source.replace(
    "if: env.SKIP_BUILD != 'true' && vars.AIML_DAILY_STAGE20_PREPOST_INVENTORY_ENABLED == '1'",
    "if: env.SKIP_BUILD != 'true'")) ,/stage20_observer_fail_closed_guard_missing/);
});
test("post cannot run without verified success of pre",()=>{
  const broken=source.replace(
    "if: env.SKIP_BUILD != 'true' && vars.AIML_DAILY_STAGE20_PREPOST_INVENTORY_ENABLED == '1' && steps.shadow_stage20_pre.outcome == 'success'",
    "if: env.SKIP_BUILD != 'true' && vars.AIML_DAILY_STAGE20_PREPOST_INVENTORY_ENABLED == '1'"
  );
  assert.throws(()=>auditStage20ObserverWiring(broken),/stage20_observer_post_binding_invalid/);
});
test("observer errors must not block normal Daily publication",()=>{
  const start=source.indexOf("      - name: "+post);
  const end=source.indexOf("\n      - name:",start+1);
  assert.ok(start>=0 && end>start);
  const original=source.slice(start,end);
  const mutated=original.replace(/^        continue-on-error: true$/m,"");
  assert.notEqual(mutated,original);
  const broken=source.slice(0,start)+mutated+source.slice(end);
  assert.throws(()=>auditStage20ObserverWiring(broken),/stage20_observer_fail_closed_guard_missing/);
});
test("Daily cycle remains mandatory and cannot be hidden by observer",()=>{
  const broken=source.replace(
    'id: daily_cycle\n        if: env.SKIP_BUILD != \'true\'',
    'id: daily_cycle\n        continue-on-error: true\n        if: env.SKIP_BUILD != \'true\''
  );
  assert.throws(()=>auditStage20ObserverWiring(broken),/stage20_observer_cycle_failure_not_propagated/);
});
test("observer must not upload its unreviewed manifest",()=>{
  const broken=source.replace(
    'node engine-v1/jobs/observe-stage20-data-inventory.mjs post "$DAY_KEY"',
    'node engine-v1/jobs/observe-stage20-data-inventory.mjs post "$DAY_KEY"\n          actions/upload-artifact@v4'
  );
  assert.throws(()=>auditStage20ObserverWiring(broken),/stage20_observer_fail_closed_guard_missing/);
});

test("failure-only observer must require actual failed Daily cycle outcome",()=>{
  const broken=source.replace(" && steps.daily_cycle.outcome == 'failure'","");
  assert.throws(()=>auditStage20ObserverWiring(broken),
    /stage20_failed_cycle_observation_guard_missing/);
});
test("failed-cycle observation never overrides failed Daily or uploads incomplete evidence",()=>{
  const broken=source.replace(
    'observe-stage20-data-inventory.mjs failed-post "$DAY_KEY"',
    'observe-stage20-data-inventory.mjs failed-post "$DAY_KEY"\n          git push origin main'
  );
  assert.throws(()=>auditStage20ObserverWiring(broken),
    /stage20_failed_cycle_observation_guard_missing/);
});
test("failed-cycle observation cannot become always-on",()=>{
  const broken=source.replace(
    "failure() && env.SKIP_BUILD != 'true' && vars.AIML_DAILY_STAGE20_PREPOST_INVENTORY_ENABLED == '1'",
    "failure() && env.SKIP_BUILD != 'true'"
  );
  assert.throws(()=>auditStage20ObserverWiring(broken),
    /stage20_failed_cycle_observation_guard_missing/);
});

test("failure summary upload cannot include full manifest or private data paths",()=>{
  const broken=source.replace(
    "path: ${{ runner.temp }}/aiml-stage20-failure-summary.json",
    "path: ${{ runner.temp }}/aiml-stage20-failure-post.json"
  );
  assert.throws(()=>auditStage20ObserverWiring(broken),
    /stage20_failed_cycle_summary_upload_unsafe/);
});
test("failure summary upload cannot occur without verified failed-cycle observation",()=>{
  const broken=source.replace(" && steps.shadow_stage20_failed_cycle.outcome == 'success'","");
  assert.throws(()=>auditStage20ObserverWiring(broken),
    /stage20_failed_cycle_summary_upload_unsafe/);
});
test("failure summary upload retention must be exactly one day in its own step",()=>{
  const start=source.indexOf("      - name: Preserve incomplete Stage20 failure summary only (default OFF)");
  assert.ok(start>=0);
  const end=source.indexOf("\n      - name:",start+1);
  assert.ok(end>start);
  const step=source.slice(start,end);
  const retention=/^([ \t]*retention-days:[ \t]*)1[ \t]*$/m;
  assert.match(step,retention);
  for(const value of ["0","10","14","90","1.5","1\n          retention-days: 90"]){
    const changed=step.replace(retention,(_,prefix)=>prefix+value);
    assert.notEqual(changed,step);
    const broken=source.slice(0,start)+changed+source.slice(end);
    assert.throws(()=>auditStage20ObserverWiring(broken),
      /stage20_failed_cycle_summary_upload_unsafe/);
  }
  assert.throws(()=>auditStage20ObserverWiring(source.slice(0,start)+step.replace(retention,"")+source.slice(end)),
    /stage20_failed_cycle_summary_upload_unsafe/);
});
