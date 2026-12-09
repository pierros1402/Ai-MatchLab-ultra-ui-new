import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
for(const workflow of ['daily-deploy-snapshot.yml','intraday-deploy-snapshot-refresh.yml']){
 test(workflow+' preserves independent default-off B checkpoint boundary',()=>{
  const text=fs.readFileSync(new URL('../../.github/workflows/'+workflow,import.meta.url),'utf8');
  assert.ok(text.includes('AIML_COMMON_MATCH_PLAN_B_CHECKPOINT_ENABLED: "${{ vars.AIML_COMMON_MATCH_PLAN_B_CHECKPOINT_ENABLED || \'0\' }}"'));
  const call='node engine-v1/jobs/checkpoint-common-match-plan-b-candidates.mjs "$DAY_KEY"';
  assert.equal(text.split(call).length,2);
  assert.equal(text.split('node engine-v1/jobs/collect-three-plan-receipts.mjs "$DAY_KEY"').length,2);
  assert.ok(text.includes("AIML_THREE_PLAN_WORKFLOW_RECEIPTS_ENABLED: \"${{ vars.AIML_THREE_PLAN_WORKFLOW_RECEIPTS_ENABLED || '0' }}\""));
  assert.equal(text.split('node engine-v1/jobs/collect-three-plan-combined-evidence.mjs "$DAY_KEY"').length,2);
  for(const key of ['AIML_THREE_PLAN_COMBINED_WORKFLOW_ENABLED','AIML_THREE_PLAN_COMBINED_COLLECTION_ENABLED','AIML_THREE_PLAN_COMBINED_STORE_ENABLED']){
   assert.ok(text.includes(key+': "${{ vars.'+key+" || '0' }}\""));
  }
  assert.match(text,/--settle-only\s*\n\s*else\s*\n\s*node engine-v1\/jobs\/build-unified-production-day\.js "\$DAY_KEY"\s*\n\s*node engine-v1\/jobs\/checkpoint-market-selected-plan-a-candidates\.mjs "\$DAY_KEY"\s*\n\s*#[^\n]*\n\s*node engine-v1\/jobs\/checkpoint-common-match-plan-b-candidates\.mjs "\$DAY_KEY"\s*\n\s*#[^\n]*\n\s*node engine-v1\/jobs\/checkpoint-shadow-plan-c-candidates\.mjs "\$DAY_KEY"\s*\n\s*node engine-v1\/jobs\/collect-three-plan-receipts\.mjs "\$DAY_KEY"\s*\n\s*node engine-v1\/jobs\/collect-three-plan-combined-evidence\.mjs "\$DAY_KEY"\s*\n\s*fi/);
  assert.ok(!text.includes('data/common-match-plan-b-candidates/'),'B evidence must never enter generic staging allowlists');
 });
}
