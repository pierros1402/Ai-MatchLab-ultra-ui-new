import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {shouldDeferIntradayValueRecovery} from '../jobs/run-intraday-snapshot-refresh.js';

test('inline recovery remains default unless explicitly opted out',()=>{
  for(const options of [{},{deferValueRecovery:false},{deferValueRecovery:'true'},{deferValueRecovery:1}]) assert.equal(shouldDeferIntradayValueRecovery(options),false);
  assert.equal(shouldDeferIntradayValueRecovery(),false);
  assert.equal(shouldDeferIntradayValueRecovery({deferValueRecovery:true}),true);
});
test('deferred snapshot branch neither invokes recovery nor replaces its evidence',()=>{
  const source=fs.readFileSync(new URL('../jobs/run-intraday-snapshot-refresh.js',import.meta.url),'utf8');
  const start=source.indexOf('  if (shouldDeferIntradayValueRecovery(options)) {');
  const boundary=source.indexOf('  } else {',start);
  const end=source.indexOf('  console.log("[intraday-snapshot-refresh] export-snapshot:done"',boundary);
  assert.ok(start>=0&&boundary>start&&end>boundary);
  assert.doesNotMatch(source.slice(start,boundary),/recoverValueDataDay|writeFileSync|exportDeploySnapshotDay/);
  assert.match(source.slice(boundary,end),/recoverValueDataDay/);
  assert.match(source.slice(boundary,end),/value-data-recovery\.json/);
  assert.match(source.slice(boundary,end),/exportDeploySnapshotDay/);
  assert.match(source,/value === "--defer-value-recovery"[\s\S]*?out\.deferValueRecovery = true/);
});
test('production deferral retains settlement-first contract and downstream recovery gate',()=>{
  const source=fs.readFileSync(new URL('../../.github/workflows/intraday-deploy-snapshot-refresh.yml',import.meta.url),'utf8');
  const markers=['Checkpoint current Value settlement independently','Promote current Value settlement comparison','Run intraday snapshot refresh','Commit independent LIVE/FT snapshot checkpoint','Promote independent LIVE/FT public checkpoint','Verify and persist derived history foundations before Details recovery','Repair derived details after verified history preparation','Refresh and enforce intraday foundation health'];
  const positions=markers.map(m=>source.indexOf('      - name: '+m+'\n'));
  assert.ok(positions.every((p,i)=>p>=0&&(i===0||p>positions[i-1])));
  assert.match(source.slice(positions[2],positions[3]),/--defer-value-recovery/);
  assert.match(source.slice(positions[6],positions[7]),/node engine-v1\/jobs\/recover-value-data-day\.js "\$DAY_KEY" --apply/);
});
