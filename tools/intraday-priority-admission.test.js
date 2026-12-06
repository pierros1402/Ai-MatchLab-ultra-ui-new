import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const source = fs.readFileSync(new URL('../.github/workflows/intraday-deploy-snapshot-refresh.yml', import.meta.url), 'utf8');
const loop = source.match(/for WORKFLOW in ([^;]+); do/);
assert.ok(loop, 'workflow-priority loop exists');
assert.deepEqual(loop[1].split(/\s+/), [
  'daily-deploy-snapshot.yml',
  'daily-autonomous.yml',
  'value-data-alarm.yml',
  'value-data-recovery.yml'
]);

const validator = source.match(/COUNT="\$\(python3 -c '([^']+)' "\$RESPONSE_FILE" 2>\/dev\/null \|\| true\)"/);
assert.ok(validator, 'the executable workflow counter is present');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'intraday-admission-'));
function count(payload) {
  const file = path.join(tmp, 'payload.json');
  fs.writeFileSync(file, JSON.stringify(payload));
  const run = spawnSync('python3', ['-c', validator[1], file], { encoding: 'utf8' });
  assert.equal(run.error, undefined);
  return { code: run.status, output: run.stdout.trim() };
}
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

test('pending maintenance or daily must deny intraday admission', () => {
  for (const status of ['queued', 'pending', 'waiting', 'in_progress', 'requested']) {
    assert.deepEqual(count({ workflow_runs: [{ status }] }), { code: 0, output: '1' });
  }
});
test('completed workflow does not occupy priority writer lane', () => {
  assert.deepEqual(count({ workflow_runs: [{ status: 'completed' }] }), { code: 0, output: '0' });
  assert.deepEqual(count({ workflow_runs: [{ status: 'completed' }, { status: 'pending' }] }), { code: 0, output: '1' });
});
test('malformed API payloads fail closed', () => {
  for (const payload of [{}, [], { workflow_runs: null }, { workflow_runs: {} }, { workflow_runs: [null] }, { workflow_runs: [{}] }, { workflow_runs: [{ status: '' }] }, { workflow_runs: [{ status: 2 }] }]) {
    assert.notEqual(count(payload).code, 0);
  }
});
test('valid empty list means no higher-priority writers', () => {
  assert.deepEqual(count({ workflow_runs: [] }), { code: 0, output: '0' });
});

// Production authority must remain scoped to the admitted main-branch writer.
test('non-main runs cannot acquire production writer authority', () => {
  const admission = source.match(/^  admission:\n([\s\S]*?)(?=^  refresh-and-commit-snapshot:)/m);
  assert.ok(admission);
  assert.match(admission[1], /^    if: github\.ref == 'refs\/heads\/main'$/m);
  const writer = source.match(/^  refresh-and-commit-snapshot:\n([\s\S]*?)(?=^    steps:)/m);
  assert.ok(writer);
  assert.match(writer[1], /^    if: github\.ref == 'refs\/heads\/main' && needs\.admission\.outputs\.allow_writer == 'true' && needs\.readonly-regression-preflight\.outputs\.verified_sha == github\.sha$/m);
  assert.match(writer[1], /^    permissions:\n      contents: write\n      issues: write\n      actions: read$/m);
  const permissions = source.match(/^permissions:\n([\s\S]*?)(?=^jobs:)/m);
  assert.ok(permissions);
  assert.equal(permissions[1].trim(), 'contents: read\n  actions: read');
});


test('post-slot priority rejection precedes expensive history and dependency work', () => {
  const priority = source.indexOf('      - name: Recheck higher-priority writers after slot acquisition');
  const history = source.indexOf('      - name: Load complete history of the selected branch only');
  const install = source.indexOf('      - name: Install root dependencies');
  assert.ok(priority >= 0 && history > priority && install > history);
  assert.match(source.slice(history, install), /if: env\.SKIP_BUILD != 'true'/);
  assert.match(source.slice(priority, history), /SKIP_BUILD=true/);
});

test('regression preflight has no writer authority and writer binds exact source', () => {
  const preflight = source.match(/^  readonly-regression-preflight:\n([\s\S]*?)(?=^  refresh-and-commit-snapshot:)/m);
  assert.ok(preflight);
  assert.match(preflight[1], /^    permissions:\n      contents: read$/m);
  assert.match(preflight[1], /persist-credentials: false/);
  assert.doesNotMatch(preflight[1], /concurrency:|contents: write|secrets\./);
  assert.match(preflight[1], /HISTORY_PRESERVATION_REQUIRED: "0"/);
  assert.match(preflight[1], /node tools\/run-value-data-regression-guards\.mjs/);
  assert.match(preflight[1], /test "\$\(git rev-parse HEAD\)" = "\$GITHUB_SHA"/);
  assert.match(preflight[1], /git diff --exit-code/);
  assert.match(preflight[1], /git diff --cached --exit-code/);
  const writer = source.slice(source.indexOf('  refresh-and-commit-snapshot:'));
  assert.match(writer, /needs: \[admission, readonly-regression-preflight\]/);
  assert.match(writer, /group: ai-matchlab-data-writer/);
  assert.match(writer, /test "\$VERIFIED_SHA" = "\$GITHUB_SHA"/);
  assert.match(writer, /test "\$\(git rev-parse HEAD\)" = "\$VERIFIED_SHA"/);
  assert.doesNotMatch(writer, /node tools\/run-value-data-regression-guards\.mjs/);
});


test('public LIVE/FT checkpoint precedes independent Value settlement and promotion', () => {
  const names = [
    'Persist authoritative intraday truth checkpoint',
    'Run intraday snapshot refresh',
    'Commit independent LIVE/FT snapshot checkpoint',
    'Promote independent LIVE/FT public checkpoint',
    'Checkpoint current Value settlement independently',
    'Promote current Value settlement comparison',
    'Persist upcoming Value data alarms before downstream gates'
  ];
  const offsets = names.map(name => {
    const marker = '      - name: ' + name + '\n';
    assert.equal(source.split(marker).length, 2, name + ' must occur exactly once');
    return source.indexOf(marker);
  });
  assert.ok(offsets.every((offset, index) => index === 0 || offset > offsets[index - 1]));
});
