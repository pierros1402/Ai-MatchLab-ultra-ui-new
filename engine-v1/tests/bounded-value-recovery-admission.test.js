import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const source=fs.readFileSync(new URL('../../.github/workflows/value-data-recovery.yml',import.meta.url),'utf8');
const [diagnose,recover]=source.split('\n  recover:\n');
test('diagnosis is main-only read-only and outside shared writer lock',()=>{
  assert.match(diagnose,/^permissions:\n  contents: read$/m);
  assert.match(diagnose,/if: github\.ref == 'refs\/heads\/main'/);
  assert.match(diagnose,/persist-credentials: false/);
  assert.doesNotMatch(diagnose,/contents: write|ai-matchlab-data-writer|--apply|preserve-history/);
  assert.match(diagnose,/source=\$GITHUB_SHA/);
});
test('writer requires exact diagnosis and main-only authority',()=>{
  assert.match(recover,/needs: diagnose/);
  assert.match(recover,/if: github\.ref == 'refs\/heads\/main' && inputs\.apply && needs\.diagnose\.outputs\.source == github\.sha/);
  assert.match(recover,/contents: write/);
  assert.match(recover,/group: ai-matchlab-data-writer/);
  assert.match(recover,/cancel-in-progress: false/);
});
test('stale source rejected before repair and no blind rebase',()=>{
  const markers=['Reject stale source before repair','Verify Value recovery regression guards','Revalidate admitted source and diagnose under writer lock','Apply bounded repair and verify foundation','Commit only repaired artifacts and evidence','Publish and verify the repaired historical snapshot'];
  const offsets=markers.map(m=>recover.indexOf(m));
  assert(offsets.every((p,i)=>p>=0&&(!i||p>offsets[i-1])));
  assert.equal((recover.match(/git ls-remote origin refs\/heads\/main/g)||[]).length,3);
  assert.match(recover,/git push origin HEAD:main/);
  assert.doesNotMatch(recover,/git-push-rebase-retry|git push --force/);
  assert.match(recover,/always\(\) && steps\.admitted\.outcome == 'success'/);
});
