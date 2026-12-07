import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const source=fs.readFileSync(new URL('../../.github/workflows/value-data-recovery.yml',import.meta.url),'utf8');
const [diagnose,tail]=source.split('\n  recover:\n');
const [recover,publication]=tail.split('\n  publish:\n');
test('diagnosis is main-only read-only and outside shared writer lock',()=>{
  assert.match(diagnose,/^permissions:\n  contents: read$/m);
  assert.match(diagnose,/if: github\.ref == 'refs\/heads\/main'/);
  assert.match(diagnose,/persist-credentials: false/);
  assert.doesNotMatch(diagnose,/contents: write|ai-matchlab-data-writer|--apply|preserve-history/);
  assert.match(diagnose,/source=\$GITHUB_SHA/);
});
test('writer requires exact diagnosis and main-only authority',()=>{
  assert.match(recover,/needs: diagnose/);
  assert.match(recover,/if: github\.ref == 'refs\/heads\/main' && needs\.diagnose\.outputs\.eligible == 'true' && \(github\.event_name == 'workflow_run' \|\| inputs\.apply\) && needs\.diagnose\.outputs\.source == github\.sha/);
  assert.match(recover,/contents: write/);
  assert.match(recover,/group: ai-matchlab-data-writer/);
  assert.match(recover,/cancel-in-progress: false/);
});
test('stale source rejected before repair and no blind rebase',()=>{
  const markers=['Reject stale source before repair','Verify Value recovery regression guards','Revalidate admitted source and diagnose under writer lock','Apply bounded repair and verify foundation','Commit only repaired artifacts and evidence','Preserve applied repair evidence even when later verification failed','Release verified publication binding after history custody'];
  const offsets=markers.map(m=>recover.indexOf(m));
  assert(offsets.every((p,i)=>p>=0&&(!i||p>offsets[i-1])));
  assert.equal((recover.match(/git ls-remote origin refs\/heads\/main/g)||[]).length,3);
  assert.match(recover,/git push origin HEAD:main/);
  assert.doesNotMatch(recover,/git-push-rebase-retry|git push --force/);
  assert.match(recover,/always\(\) && steps\.admitted\.outcome == 'success'/);
});

test('automatic trigger is restricted to failed completed main Intraday and rechecked under lock',()=>{
  assert.match(source,/workflow_run:\n    workflows: \['Intraday deploy snapshot refresh'\]\n    types: \[completed\]\n    branches: \[main\]/);
  assert.match(diagnose,/github\.event\.workflow_run\.conclusion == 'failure'/);
  assert.match(diagnose,/node tools\/resolve-bounded-value-recovery-trigger\.mjs/);
  const check=recover.indexOf('node tools/bounded-value-recovery-attempt.mjs check');
  const apply=recover.indexOf('node engine-v1/jobs/recover-value-data-day.js "$DAY_KEY" --apply');
  const record=recover.indexOf('node tools/bounded-value-recovery-attempt.mjs record');
  const stage=recover.indexOf('node tools/stage-bounded-value-recovery.mjs');
  const commit=recover.indexOf('git commit -m');
  assert(check>=0&&check<apply&&apply<record&&record<stage&&stage<commit);
  assert.equal((recover.match(/^\s+if: steps\.replay\.outputs\.apply == 'true'$/gm)||[]).length,3);
  assert.match(recover,/data\/bounded-value-recovery-attempts\//);
});

test('publication replay is isolated from repair, staging and commit',()=>{
  const step=name=>recover.split('      - name: '+name+'\n')[1]?.split('\n      - ')[0]||'';
  for(const name of ['Revalidate admitted source and diagnose under writer lock','Apply bounded repair and verify foundation','Commit only repaired artifacts and evidence']){
    assert.match(step(name),/^        if: steps\.replay\.outputs\.apply == 'true'$/m);
    assert.doesNotMatch(step(name),/republish/);
  }
  const bind=step('Bind committed snapshot for publication-only replay');
  assert.match(bind,/if: steps\.replay\.outputs\.republish == 'true'/);
  assert.match(bind,/test "\$GITHUB_EVENT_NAME" = workflow_run/);
  assert.match(bind,/test "\$\(git rev-parse HEAD\)" = "\$GITHUB_SHA"/);
  assert.doesNotMatch(bind,/--apply|git add|git commit|git push/);
  const release=step('Release verified publication binding after history custody');
  assert.match(release,/if: steps\.replay\.outputs\.apply == 'true' \|\| steps\.replay\.outputs\.republish == 'true'/);
  assert.match(release,/test "\$\(git rev-parse HEAD\)" = "\$PUBLISHED_REF"/);
  assert.match(release,/echo "ref=\$PUBLISHED_REF" >> "\$GITHUB_OUTPUT"/);
  assert.match(release,/echo "day=\$DAY_KEY" >> "\$GITHUB_OUTPUT"/);
  assert.doesNotMatch(recover,/retry-bounded-value-publication\.sh|CRON_SECRET/);
  assert.match(publication,/needs: recover/);
  assert.match(publication,/if: github\.ref == 'refs\/heads\/main' && needs\.recover\.outputs\.publication_ref != '' && needs\.recover\.outputs\.publication_day != ''/);
  assert.match(publication,/permissions:\n      contents: read/);
  assert.match(publication,/group: ai-matchlab-data-writer/);
  assert.match(publication,/ref: \$\{\{ needs\.recover\.outputs\.publication_ref \}\}/);
  assert.match(publication,/DAY_KEY: \$\{\{ needs\.recover\.outputs\.publication_day \}\}/);
  assert.match(publication,/PUBLISHED_REF: \$\{\{ needs\.recover\.outputs\.publication_ref \}\}/);
  assert.match(publication,/bash tools\/retry-bounded-value-publication\.sh "\$DAY_KEY" "\$PUBLISHED_REF"/);
  assert.doesNotMatch(publication,/contents: write|--apply|git add|git commit|git push|stage-bounded-value-recovery|preserve-history/);
});

test('both production and isolated recovery regenerate invariants before the freshness gate',()=>{
  const qualification=fs.readFileSync(new URL('../../.github/workflows/bounded-value-recovery-operational-qualification.yml',import.meta.url),'utf8');
  for(const workflow of [recover,qualification]){
    const apply=workflow.indexOf('node engine-v1/jobs/recover-value-data-day.js "$DAY_KEY" --apply');
    const regenerate=workflow.indexOf('node engine-v1/jobs/run-snapshot-invariant-check.js "$DAY_KEY"\n');
    const gate=workflow.indexOf('node engine-v1/jobs/run-snapshot-invariant-check.js "$DAY_KEY" --gate');
    const foundation=workflow.indexOf('node engine-v1/jobs/build-foundation-integrity-report.js --date="$DAY_KEY" --no-latest --gate');
    assert(apply>=0&&apply<regenerate&&regenerate<gate&&gate<foundation);
  }
});

test('recovery uses target-only manifest refresh and non-persistent research',()=>{
  const read=p=>fs.readFileSync(new URL(p,import.meta.url),'utf8');
  const producer=read('../jobs/recover-value-data-day.js');
  const exporter=read('../jobs/export-deploy-snapshot-day.js');
  const builder=read('../jobs/build-details-day.js');
  const ai=read('../ai-match-intelligence/build-ai-details-block.js');
  const research=read('../ai-match-intelligence/fetch-match-research.js');
  assert.match(producer,/refreshBoundedRecoveryManifest/);
  assert.match(producer,/refreshManifest\(dayKey, plan\.fixtureIds\)/);
  assert.match(producer,/boundedRecovery: true/);
  const bounded=exporter.split('export function refreshBoundedRecoveryManifest')[1].split('export async function exportDeploySnapshotDay')[0];
  assert.match(bounded,/recovery_non_target_detail_drift/);
  assert.match(bounded,/recovery_immutable_file_drift/);
  assert.equal((bounded.match(/writeJsonStable\(/g)||[]).length,1);
  assert.match(bounded,/writeJsonStable\(manifestFile,manifest\)/);
  assert.match(builder,/allRows: context, rebuild, boundedRecovery/);
  assert.match(ai,/persist: !boundedRecovery/);
  assert.match(research,/if \(persist\) writeResearchCache/);
});
