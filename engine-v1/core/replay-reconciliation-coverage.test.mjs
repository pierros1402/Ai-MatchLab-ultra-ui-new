import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buildReplayCoverage,qualifyReplayEnvelope} from './replay-reconciliation-coverage.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex'),bytes=o=>Buffer.from(JSON.stringify(o));
function fixture(){
 const path='data/canonical-fixtures/2026-11-29/test.1.json',saved=bytes({x:1}),current=bytes({x:2});
 const row={path,canonicalId:'cid_test',savedSha256:hash(saved),currentSha256:hash(current),boundedTruthQualified:true,decision:'EXACT_TERMINAL_BUNDLE',publicationAuthorized:false};
 const audit={schema:'ai-matchlab.canonical-replay-reconciliation-audit.v3',dayKey:'2026-11-29',publicationAuthorized:false,files:[{path,qualified:false,savedSha256:row.savedSha256,currentSha256:row.currentSha256,sourceBindings:[{canonicalId:row.canonicalId,provider:'espn',exactArchivedBinding:true}],fieldDiff:{fixtures:[{path:[row.canonicalId,'status']}],envelope:[{path:['sourceMeta']}],fixtureOrderChanged:false}}]};
 const producerCommit='a'.repeat(40),common={dayKey:audit.dayKey,producerCommit,fullCurrentTruthQualified:false,canonicalWriteAuthorized:false,publicationAuthorized:false};
 return {audit,espn:{...common,schema:'ai-matchlab.espn-replay-bounded-truth-qualification.v1',rows:[row]},fs:{...common,schema:'ai-matchlab.independent-flashscore-replay-observations.v1',rows:[]},producerCommit,saved,current};
}
function run(f){const auditBytes=bytes(f.audit);return buildReplayCoverage({auditBytes,espnBytes:bytes({reconciliationSha256:hash(auditBytes),...f.espn}),flashscoreBytes:bytes({reconciliationSha256:hash(auditBytes),...f.fs}),producerCommit:f.producerCommit,readSaved:()=>f.saved,readCurrent:()=>f.current});}
test('all row evidence accounted without admitting file or envelope',()=>{const r=run(fixture());assert.equal(r.summary.boundedQualifiedRows,1);assert.equal(r.summary.blockedFilesWithAllRowsBoundedQualified,1);assert.equal(r.files[0].fileAdmissionAuthorized,false);assert.equal(r.fullCurrentTruthQualified,false);assert.equal(r.files[0].envelopeChanges.length,1);});
test('unobserved row remains hold',()=>{const f=fixture();f.espn.rows=[];assert.equal(run(f).summary.holdRows,1)});
for(const [name,mutate] of Object.entries({digest:f=>f.espn.reconciliationSha256='0'.repeat(64),commit:f=>f.fs.producerCommit='b'.repeat(40),authority:f=>f.espn.publicationAuthorized=true,duplicate:f=>f.espn.rows.push({...f.espn.rows[0]}),orphan:f=>f.espn.rows[0].canonicalId='other',rowHash:f=>f.espn.rows[0].currentSha256='0'.repeat(64),bytes:f=>f.current=bytes({x:3}),provider:f=>f.audit.files[0].sourceBindings[0].provider='flashscore',unbound:f=>f.audit.files[0].sourceBindings[0].exactArchivedBinding=false,decision:f=>f.espn.rows[0].decision='HOLD',missingDiff:f=>f.audit.files[0].fieldDiff.fixtures=[],path:f=>f.audit.files[0].path='../other.json'}))test('rejects '+name,()=>{const f=fixture();mutate(f);assert.throws(()=>run(f))});

function envelopeFixture(){
 const dayKey='2026-11-29',leagueSlug='test.1',before={dayKey,leagueSlug,count:1,fixtures:[{canonicalId:'cid_test',lastSeenAt:dayKey+'T08:00:00Z'}],updatedAt:dayKey+'T08:00:00Z',sourceMeta:{requestedDayKey:dayKey,acquisitionProvider:'espn_all_scoreboard',requestedLeagueSlug:'all',mode:'supplemental_target_seed_only'}};
 const after=JSON.parse(JSON.stringify(before));after.updatedAt=dayKey+'T20:00:00Z';
 Object.assign(after.sourceMeta,{acquisitionProvider:'espn_direct_league_status',requestedLeagueSlug:leagueSlug,mode:'targeted_live_status_refresh',providerFetchSlugs:[leagueSlug],mergedAt:after.updatedAt,
 exactIdAdjacentDateFallback:{candidates:0,matches:0,fetches:[]},exactEventSummaryReconciliation:{removalEvidenceSchema:'ai-matchlab.exact-wrongday-removal.v2',recoveredRemovalEvidenceRows:0,currentRunWrongDayRemovedRows:0,candidates:0,sameDayMatches:0,wrongDayMatches:0,wrongDayRemovedRows:0,wrongDayIdentityRejectedRows:0,fetches:[],policy:{exactProviderIdOnly:true,authoritativeEventDayOnly:true,teamIdentityRequired:true,homeAwayOrientationRequired:true,crossDayStatusPromotion:false,heuristicFinalPromotion:false}}});
 return {before,after,rows:[{canonicalId:'cid_test',provider:'espn',boundedTruthQualified:true}],dayKey,leagueSlug};
}
const env=f=>qualifyReplayEnvelope(f.before,f.after,f.rows,f.dayKey,f.leagueSlug);
test('empty ESPN producer envelope structurally matches without historical authority',()=>{const r=env(envelopeFixture());assert.equal(r.structuralCompatibility,true,r.reason);assert.equal(r.historicalProvenanceVerified,false)});
for(const [name,mutate] of Object.entries({unknownMeta:f=>f.after.sourceMeta.extra=true,wrongDay:f=>f.after.sourceMeta.requestedDayKey='2026-11-30',wrongLeague:f=>f.after.sourceMeta.providerFetchSlugs=['other.1'],clock:f=>f.after.sourceMeta.mergedAt=f.before.updatedAt,removal:f=>f.after.sourceMeta.exactEventSummaryReconciliation.wrongDayRemovedRows=1,policy:f=>f.after.sourceMeta.exactEventSummaryReconciliation.policy.heuristicFinalPromotion=true,prior:f=>f.before.sourceMeta.exactIdAdjacentDateFallback={candidates:1},count:f=>f.after.count=2,identity:f=>f.after.fixtures[0].canonicalId='other',rowHold:f=>f.rows[0].boundedTruthQualified=false}))test('envelope holds '+name,()=>{const f=envelopeFixture();mutate(f);assert.equal(env(f).structuralCompatibility,false)});
function flashEnvelope(){const f=envelopeFixture();f.rows[0].provider='flashscore';f.after.sourceMeta={...f.before.sourceMeta,flashscoreFinalRefresh:{matchedBy:'exact_source_id',requestedDayKey:f.dayKey,offsets:[0],changedRows:1,mergedAt:f.after.updatedAt}};return f;}
test('exact Flashscore envelope structurally matches',()=>assert.equal(env(flashEnvelope()).structuralCompatibility,true));
test('Flashscore count drift holds',()=>{const f=flashEnvelope();f.after.sourceMeta.flashscoreFinalRefresh.changedRows=2;assert.equal(env(f).structuralCompatibility,false)});
test('Flashscore prior observation requires lineage',()=>{const f=flashEnvelope();f.before.sourceMeta.flashscoreFinalRefresh={};assert.equal(env(f).structuralCompatibility,false)});

test('ESPN producer merge clock may precede write clock',()=>{const f=envelopeFixture();f.after.updatedAt='2026-11-29T20:00:00.001Z';assert.equal(env(f).structuralCompatibility,true)});
test('ESPN observation after merge holds',()=>{const f=envelopeFixture();f.after.fixtures[0].lastSeenAt='2026-11-29T20:00:01Z';assert.equal(env(f).structuralCompatibility,false)});
test('Flashscore latest counter is not historical lineage',()=>{const f=flashEnvelope();f.before.count=f.after.count=2;f.before.fixtures.push({canonicalId:'cid_other',lastSeenAt:f.before.updatedAt});f.after.fixtures.push({canonicalId:'cid_other',lastSeenAt:f.after.updatedAt});f.rows.push({canonicalId:'cid_other',provider:'flashscore',boundedTruthQualified:true});const r=env(f);assert.equal(r.reason,'flashscore_intermediate_lineage_required');assert.equal(r.structuralCompatibility,false);assert.equal(r.latestRefreshCounter,1)});

function certificateEnvelope(){
 const f=envelopeFixture();
 f.before.fixtures[0].source='espn';
 f.before.fixtures[0].exactProviderKickoffEvidence={observedAt:f.before.updatedAt,header:{competitions:[{recent:true}]}};
 f.after=structuredClone(f.before);
 f.after.fixtures[0].exactProviderKickoffEvidence.observedAt=f.dayKey+'T21:00:00Z';
 f.after.fixtures[0].exactProviderKickoffEvidence.header.competitions[0].recent=false;
 f.rows[0].decision='EXACT_KICKOFF_CERTIFICATE_REFRESH';
 return f;
}
test('certificate-only row refresh permits exactly unchanged envelope',()=>{const r=env(certificateEnvelope());assert.equal(r.kind,'ESPN_CERTIFICATE_ONLY_UNCHANGED_ENVELOPE',r.reason);assert.equal(r.structuralCompatibility,true);assert.equal(r.historicalProvenanceVerified,false)});
for(const [name,mutate] of Object.entries({
 metadata:f=>f.after.sourceMeta.extra=true,
 writeClock:f=>f.after.updatedAt=f.dayKey+'T21:00:00Z',
 score:f=>f.after.fixtures[0].scoreHome=2,
 identity:f=>f.after.fixtures[0].source='flashscore',
 missingDelta:f=>f.after=structuredClone(f.before),
 duplicate:f=>f.rows.push({...f.rows[0]}),
 wrongRow:f=>f.rows[0].canonicalId='other',
 missingPrior:f=>delete f.before.fixtures[0].exactProviderKickoffEvidence,
 extraUnqualifiedRow:f=>{const x={canonicalId:'other',source:'espn',lastSeenAt:f.before.updatedAt};f.before.fixtures.push(x);f.after.fixtures.push({...x,scoreHome:1});f.before.count=f.after.count=2}
}))test('certificate-only envelope rejects '+name,()=>{const f=certificateEnvelope();mutate(f);assert.equal(env(f).structuralCompatibility,false)});
