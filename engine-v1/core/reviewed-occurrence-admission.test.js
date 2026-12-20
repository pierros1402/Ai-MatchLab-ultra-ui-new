import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {qualifyOccurrenceAdmission as qualify,parseOccurrenceSource} from './reviewed-occurrence-admission.js';
const hash=b=>createHash('sha256').update(b).digest('hex');
const bytes=v=>Buffer.from(JSON.stringify(v));
const league='fra.coupe_de_france',days=['2026-12-18','2026-12-19'];
const nowMs=Date.parse('2026-12-18T10:00:00Z');
const pin={candidateSha:'a'.repeat(40),inputSha:'b'.repeat(40),inputDataTree:'c'.repeat(40)};
function fixture(){
  const common={leagueSlug:league,providerIds:{espn:'123'},providerTeamIds:{espn:{home:'11',away:'22'}},homeTeam:'h',awayTeam:'a',status:'PRE'};
  const rows=[{...common,canonicalId:'cid_retained',dayKey:days[0],kickoffUtc:'2026-12-18T17:00:00Z'},{...common,canonicalId:'cid_stale',dayKey:days[1],kickoffUtc:'2026-12-19T14:30:00Z'}];
  const event={id:'123',date:rows[0].kickoffUtc,status:{type:{state:'pre',completed:false}},competitions:[{competitors:[{homeAway:'home',team:{id:'11'}},{homeAway:'away',team:{id:'22'}}]}]};
  const rawSources=new Map(days.map((day,i)=>[day,bytes({leagues:[{slug:league}],events:i?[]:[event]})]));
  const sourceRequests=days.map((day,i)=>({day,url:'https://site.api.espn.com/apis/site/v2/sports/soccer/'+league+'/scoreboard?dates='+day.replaceAll('-','')+'&limit=1000',ok:true,httpStatus:200,observedAt:new Date(nowMs-1000).toISOString(),events:i?0:1,sha256:hash(rawSources.get(day))}));
  const verifiedAt=new Date(nowMs).toISOString();
  const entry={rows,observations:parseOccurrenceSource(rawSources.get(days[0]),league),sourceReceipts:sourceRequests,verifiedAt,retainedId:'cid_retained',staleId:'cid_stale'};
  const evidence={schema:'ai-matchlab.occurrence-renewal-evidence-v1',...pin,verifiedAt,productionWrite:false,publicationAuthorized:false,activationManifestCommitted:false,sourceRequests,entries:[entry]};
  const f={rawSources,priorEntries:structuredClone([entry]),currentRows:structuredClone(rows),referencePaths:{cid_stale:['data/canonical-fixtures/'+days[1]+'/'+league+'.json','data/value-data-acquisition/queue.json']},pin:{...pin},nowMs,evidence};
  return seal(f);
}
function seal(f){f.evidenceBytes=bytes(f.evidence);f.manifestBytes=bytes({schema:'ai-matchlab.reviewed-espn-occurrence-v1',entries:f.evidence.entries.map(e=>({...e,evidenceId:'sha256:'+hash(f.evidenceBytes)}))});return f;}
test('fresh exact proof admits only private candidate and binds expiry',()=>{
  const f=fixture(),p=qualify(f);assert.equal(p.status,'PRIVATE_ADMISSION_CANDIDATE_VERIFIED');assert.deepEqual(p.staleIds,['cid_stale']);assert.equal(p.expiresAtMs,nowMs+299000);assert.equal(p.productionWrite,false);assert.equal(p.activationAuthorized,false);assert.equal(p.publicationAuthorized,false);
});
const cases=[
  ['wrong pin',f=>{f.pin.inputSha='d'.repeat(40);},'INPUT_PIN_DRIFT'],
  ['expired boundary',f=>{f.nowMs+=299000;},'ADMISSION_EXPIRED'],
  ['future clock',f=>{f.nowMs--;},'VERIFICATION_CLOCK'],
  ['raw byte tampering',f=>{f.rawSources.set(days[0],Buffer.from('{}'));},'RAW_DIGEST'],
  ['missing source',f=>{f.rawSources.delete(days[1]);},'SOURCE_WINDOW'],
  ['forged source url',f=>{f.evidence.sourceRequests[0].url+='&bad=1';seal(f);},'SOURCE_RECEIPT'],
  ['authority claim',f=>{f.evidence.productionWrite=true;seal(f);},'UNEXPECTED_AUTHORITY'],
  ['rehashed observation tamper',f=>{f.evidence.entries[0].observations[0].awayId='999';seal(f);},'OBSERVATION_PROJECTION_DRIFT'],
  ['current canonical drift',f=>{f.currentRows[0].homeTeam='different';},'CURRENT_CANONICAL_DRIFT'],
  ['rehashed canonical change',f=>{f.currentRows[0].homeTeam='different';f.evidence.entries[0].rows[0].homeTeam='different';seal(f);},'PRIOR_IDENTITY_DRIFT'],
  ['unknown reference',f=>{f.referencePaths.cid_stale.push('data/deploy-snapshots/2026-12-19/details/x.json');},'REFERENCE_HOLD'],
  ['missing canonical reference',f=>{f.referencePaths.cid_stale.shift();},'REFERENCE_HOLD'],
  ['extra reference scope',f=>{f.referencePaths.cid_other=[];},'REFERENCE_SCOPE_DRIFT'],
  ['manifest not bound',f=>{f.manifestBytes=bytes({schema:'ai-matchlab.reviewed-espn-occurrence-v1',entries:[]});},'MANIFEST_OR_SCOPE_DRIFT'],
  ['unreviewed pair',f=>{f.priorEntries[0].retainedId='cid_other';},'UNREVIEWED_SCOPE'],
  ['started fixture',f=>{f.nowMs=Date.parse('2026-12-18T17:00:00Z');},'CURRENT_DECISION_HOLD']
];
for(const [name,mutate,reason] of cases)test(name,()=>{const f=fixture();mutate(f);const p=qualify(f);assert.equal(p.status,'HOLD');assert.equal(p.reason,reason);assert.equal(p.productionWrite,false);});
