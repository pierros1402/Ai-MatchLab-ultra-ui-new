import test from 'node:test';
import assert from 'node:assert/strict';
import {buildTeamIndex} from './build-current-season-indexes.js';

const row={id:'legacy_123',dayKey:'2026-11-01',kickoff:'2026-11-01T12:00Z',kickoff_ms:Date.parse('2026-11-01T12:00Z'),leagueSlug:'eng.1',homeTeam:'Home',awayTeam:'Away',scoreHome:2,scoreAway:1,status:'FT',outcome:'HOME'};

test('both team-form sides preserve the exact source and legacy reference arrays without altering match truth',()=>{
  const input={...row,sourceMatchIds:['legacy_123','cid_example'],legacyMatchIds:['older_456']};
  const before=JSON.stringify(input);
  const index=buildTeamIndex([input]);
  for(const [name,home] of [['Home',true],['Away',false]]){
    const match=index[name].matches[0];
    assert.deepEqual(match.sourceMatchIds,input.sourceMatchIds);
    assert.deepEqual(match.legacyMatchIds,input.legacyMatchIds);
    assert.notEqual(match.sourceMatchIds,input.sourceMatchIds);
    assert.notEqual(match.legacyMatchIds,input.legacyMatchIds);
    assert.equal(match.id,input.id);
    assert.equal(match.isHome,home);
    for(const field of ['dayKey','kickoff','kickoff_ms','leagueSlug','homeTeam','awayTeam','scoreHome','scoreAway','status','outcome'])assert.equal(match[field],input[field]);
    assert.equal(index[name].total.played,1);
  }
  assert.equal(JSON.stringify(input),before);
});

test('rows without explicit lineage retain their existing representation',()=>{
  const result=buildTeamIndex([row]);
  for(const name of ['Home','Away']){
    const match=result[name].matches[0];
    assert.equal(Object.hasOwn(match,'sourceMatchIds'),false);
    assert.equal(Object.hasOwn(match,'legacyMatchIds'),false);
  }
});

test('the team index never invents lineage from malformed metadata',()=>{
  const result=buildTeamIndex([{...row,sourceMatchIds:'cid_untrusted',legacyMatchIds:{id:'legacy_untrusted'}}]);
  for(const name of ['Home','Away']){
    assert.equal(Object.hasOwn(result[name].matches[0],'sourceMatchIds'),false);
    assert.equal(Object.hasOwn(result[name].matches[0],'legacyMatchIds'),false);
  }
});
