import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {qualifyFlashscoreReplay as q} from './canonical-terminal-replay-flashscore.mjs';
function fixture(){
 const dayKey='2026-11-29',kickoffUtc=dayKey+'T12:00:00.000Z',before={canonicalId:'cid_test',source:'flashscore',sourceId:'native',sourceMatchId:'native',providerIds:{flashscore:'native'},providerTeamIds:{flashscore:{home:'h',away:'a'}},leagueSlug:'test.1',leagueName:'Test',dayKey,fetchedDayKey:dayKey,kickoffUtc,homeTeam:'Home',awayTeam:'Away',status:'STATUS_SCHEDULED',rawStatus:'STATUS_SCHEDULED',scoreHome:null,scoreAway:null,lastSeenAt:dayKey+'T08:00:00Z'};
 const after={...structuredClone(before),status:'FT',statusType:'STATUS_FINAL',rawStatus:'STATUS_FINAL',minute:'FT',scoreHome:2,scoreAway:1,lastSeenAt:dayKey+'T15:00:00Z'};
 const rawBytes=Buffer.from('ZA÷TEST: League¬~AA÷native¬AE÷Home¬AF÷Away¬AD÷'+Date.parse(kickoffUtc)/1000+'¬PX÷h¬PY÷a¬AB÷3¬AC÷3¬AG÷2¬AH÷1');
 return {before,after,dayKey,rawBytes,responseSha256:createHash('sha256').update(rawBytes).digest('hex'),observedAt:'2026-11-30T00:00:00Z'};
}
test('exact played final matches producer',()=>{const r=q(fixture());assert.equal(r.boundedTruthQualified,true,r.reason);assert.equal(r.publicationAuthorized,false)});
for(const [name,mutate] of Object.entries({digest:f=>f.responseSha256='0'.repeat(64),identity:f=>f.after.canonicalId='other',prediction:f=>f.after.prediction={p:.9},score:f=>f.after.scoreHome=3,orientation:f=>f.before.providerTeamIds.flashscore={home:'a',away:'h'},terminal:f=>f.before.status='FT',clock:f=>f.after.lastSeenAt='2026-11-28T00:00:00Z',kickoff:f=>f.after.kickoffUtc='2026-11-29T13:00:00Z',missingScore:f=>{f.rawBytes=Buffer.from(f.rawBytes.toString().replace('AG÷2','AG÷'));f.responseSha256=createHash('sha256').update(f.rawBytes).digest('hex')}}))test('rejects '+name,()=>{const f=fixture();mutate(f);assert.equal(q(f).boundedTruthQualified,false)});
