import test from 'node:test';
import assert from 'node:assert/strict';
import {qualifyPersistedFlashscoreLineage as q} from './replay-flashscore-lineage.mjs';
const bytes=x=>Buffer.from(JSON.stringify(x));
function fixture(){
 const dayKey='2026-11-29',leagueSlug='test.1',clock=n=>dayKey+'T'+String(n).padStart(2,'0')+':00:00Z';
 const row=id=>({canonicalId:id,source:'flashscore',sourceId:id,sourceMatchId:id,providerIds:{flashscore:id},providerTeamIds:{flashscore:{home:'h',away:'a'}},dayKey,status:'PRE',scoreHome:null,scoreAway:null,lastSeenAt:clock(8)});
 const a={dayKey,leagueSlug,count:2,fixtures:[row('a'),row('b')],updatedAt:clock(8),sourceMeta:{}};
 const b=structuredClone(a),c=structuredClone(a);
 function update(doc,i,h){Object.assign(doc.fixtures[i],{status:'FT',rawStatus:'STATUS_FINAL',statusType:'STATUS_FINAL',minute:'FT',scoreHome:2,scoreAway:1,lastSeenAt:clock(h)});doc.updatedAt=clock(h);doc.sourceMeta.flashscoreFinalRefresh={matchedBy:'exact_source_id',requestedDayKey:dayKey,offsets:[0],changedRows:1,mergedAt:clock(h)};}
 update(b,0,10);Object.assign(c,structuredClone(b));update(c,1,12);
 return {a,b,c,dayKey,leagueSlug,qualifiedRows:['a','b']};
}
function run(f){return q({...f,saved:bytes(f.a),current:bytes(f.c),versions:[f.a,f.b,f.c].map(bytes)});}
test('two exact refreshes explain cumulative counter',()=>{const r=run(fixture());assert.equal(r.persistedLineageVerified,true,r.reason);assert.equal(r.historicalProviderObservationVerified,false);assert.equal(r.publicationAuthorized,false)});
for(const [name,mutate] of Object.entries({counter:f=>f.b.sourceMeta.flashscoreFinalRefresh.changedRows=2,identity:f=>f.b.fixtures[0].canonicalId='x',score:f=>f.b.fixtures[0].scoreHome=9,prediction:f=>f.b.fixtures[0].prediction=1,clock:f=>f.b.updatedAt=f.a.updatedAt,metadata:f=>f.b.sourceMeta.extra=true,coverage:f=>f.qualifiedRows.pop(),membership:f=>f.b.fixtures.pop()}))test('rejects '+name,()=>{const f=fixture();mutate(f);assert.equal(run(f).persistedLineageVerified,false)});
