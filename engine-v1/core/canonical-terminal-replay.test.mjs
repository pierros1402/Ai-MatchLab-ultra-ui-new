import test from 'node:test';
import assert from 'node:assert/strict';
import {qualifyCanonicalTerminalReplay as qualify} from './canonical-terminal-replay.mjs';
const encode=x=>Buffer.from(JSON.stringify(x));
function fixture() {
  const saved={dayKey:'2026-11-29',leagueSlug:'and.1',count:1,updatedAt:'2026-11-29T08:00Z',
    sourceMeta:{acquisitionProvider:'flashscore'},fixtures:[{canonicalId:'cid_one',source:'flashscore',
      sourceId:'native1',sourceMatchId:'native1',providerIds:{flashscore:'native1'},
      homeTeam:'Home',awayTeam:'Away',kickoffUtc:'2026-11-29T10:00Z',status:'STATUS_SCHEDULED',
      scoreHome:null,scoreAway:null,lastSeenAt:'2026-11-29T08:00Z'}]};
  const current=structuredClone(saved);
  current.updatedAt='2026-11-29T12:00Z';
  current.sourceMeta.flashscoreFinalRefresh={matchedBy:'exact_source_id',requestedDayKey:saved.dayKey,
    offsets:[0],mergedAt:current.updatedAt};
  Object.assign(current.fixtures[0],{status:'FT',statusType:'STATUS_FINAL',rawStatus:'STATUS_FINAL',
    minute:'FT',scoreHome:2,scoreAway:1,lastSeenAt:current.updatedAt});
  return {saved,current};
}
test('qualifies exact-native terminal advancement without granting writes',()=>{
  const {saved,current}=fixture(), result=qualify(encode(saved),encode(current));
  assert.equal(result.changes.length,1);
  assert.equal(result.publicationAuthorized,false);
  assert.equal(result.canonicalWriteAuthorized,false);
  assert.equal(qualify(encode(saved),encode(saved)).changes.length,0);
});
for(const [label,mutate] of Object.entries({
  identity:x=>x.fixtures[0].canonicalId='other', kickoff:x=>x.fixtures[0].kickoffUtc='2026-11-29T11:00Z',
  prediction:x=>x.fixtures[0].prediction={p:0.9}, native:x=>x.fixtures[0].sourceId='other',
  duplicate:x=>x.fixtures.push(x.fixtures[0]), score:x=>x.fixtures[0].scoreHome=-1,
  proof:x=>delete x.sourceMeta.flashscoreFinalRefresh,
  provenance:x=>x.sourceMeta.acquisitionProvider='other',
  clock:x=>x.fixtures[0].lastSeenAt='2026-11-28T01:00Z'
}))test(`rejects ${label} drift`,()=>{
  const {saved,current}=fixture();mutate(current);
  assert.throws(()=>qualify(encode(saved),encode(current)),/canonical_replay_/);
});
test('cannot rewrite a previously terminal score',()=>{
  const {current:saved}=fixture(),current=structuredClone(saved);current.fixtures[0].scoreHome=3;
  assert.throws(()=>qualify(encode(saved),encode(current)),/terminal_transition_denied/);
});
