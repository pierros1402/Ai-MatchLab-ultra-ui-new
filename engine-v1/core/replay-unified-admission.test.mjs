import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buildReplayCoverage} from './replay-reconciliation-coverage.mjs';
import {unifyReplayAdmission} from './replay-unified-admission.mjs';
const bytes=x=>Buffer.from(JSON.stringify(x)),hash=b=>createHash('sha256').update(b).digest('hex');
function fixture(){
 const dayKey='2026-11-29',producerCommit='a'.repeat(40),sourceTruthCommit='b'.repeat(40),path='data/canonical-fixtures/'+dayKey+'/test.1.json',raw=bytes({fixtures:[]});
 const auditBytes=bytes({schema:'ai-matchlab.canonical-replay-reconciliation-audit.v3',dayKey,changedFiles:0,files:[],publicationAuthorized:false});
 const common={dayKey,producerCommit,reconciliationSha256:hash(auditBytes),publicationAuthorized:false,canonicalWriteAuthorized:false,fullCurrentTruthQualified:false,rows:[]};
 const espnBytes=bytes({...common,schema:'ai-matchlab.espn-replay-bounded-truth-qualification.v1'}),flashscoreBytes=bytes({...common,schema:'ai-matchlab.independent-flashscore-replay-observations.v1'});
 const input={auditBytes,espnBytes,flashscoreBytes,producerCommit,sourceTruthCommit,inventory:[path],readSaved:()=>raw,readCurrent:()=>raw};
 input.coverageBytes=bytes(buildReplayCoverage(input));
 input.lineageBytes=bytes({schema:'ai-matchlab.replay-flashscore-persisted-lineage.v1',producerCommit,sourceTruthCommit,coverageSha256:hash(input.coverageBytes),publicationAuthorized:false,fullCurrentTruthQualified:false,reports:[]});
 return input;
}
test('identical full inventory permits only runner replay',()=>{const r=unifyReplayAdmission(fixture());assert.equal(r.runnerReplayAuthorized,true);assert.equal(r.publicationAuthorized,false);assert.equal(r.canonicalWriteAuthorized,false)});
for(const [name,mutate] of Object.entries({empty:f=>f.inventory=[],duplicate:f=>f.inventory.push(f.inventory[0]),unsafe:f=>f.inventory[0]='../x.json',drift:f=>f.readCurrent=()=>bytes({fixtures:[1]}),coverage:f=>{const x=JSON.parse(f.coverageBytes);x.summary.held=99;f.coverageBytes=bytes(x)},wrongCommit:f=>f.producerCommit='c'.repeat(40),lineage:f=>{const x=JSON.parse(f.lineageBytes);x.coverageSha256='0'.repeat(64);f.lineageBytes=bytes(x)},orphan:f=>{const x=JSON.parse(f.lineageBytes);x.reports=[{path:'other',publicationAuthorized:false}];f.lineageBytes=bytes(x)}}))test('rejects '+name,()=>{const f=fixture();mutate(f);assert.throws(()=>unifyReplayAdmission(f))});

function changedFixture({held=false,legacy=false}={}){
 const f=fixture(),dayKey=JSON.parse(f.auditBytes).dayKey,path=f.inventory[0],leagueSlug='test.1',id='cid_test';
 const row={canonicalId:id,source:'espn',sourceId:'123',sourceMatchId:'123',providerIds:{espn:'123'},providerTeamIds:{espn:{home:'11',away:'22'}},dayKey,leagueSlug,kickoffUtc:dayKey+'T12:00:00Z',status:'PRE',scoreHome:null,scoreAway:null,lastSeenAt:dayKey+'T08:00:00Z'};
 const before={dayKey,leagueSlug,count:1,fixtures:[row],updatedAt:dayKey+'T08:00:00Z',sourceMeta:{requestedDayKey:dayKey,acquisitionProvider:'espn_all_scoreboard',requestedLeagueSlug:'all',mode:'supplemental_target_seed_only'}};
 const after=structuredClone(before);after.updatedAt=dayKey+'T20:00:00Z';Object.assign(after.fixtures[0],{status:'FT',scoreHome:2,scoreAway:1,lastSeenAt:after.updatedAt});
 Object.assign(after.sourceMeta,{acquisitionProvider:'espn_direct_league_status',requestedLeagueSlug:leagueSlug,mode:'targeted_live_status_refresh',providerFetchSlugs:[leagueSlug],mergedAt:after.updatedAt,exactIdAdjacentDateFallback:{candidates:0,matches:0,fetches:[]},exactEventSummaryReconciliation:{removalEvidenceSchema:'ai-matchlab.exact-wrongday-removal.v2',recoveredRemovalEvidenceRows:0,currentRunWrongDayRemovedRows:0,candidates:0,sameDayMatches:0,wrongDayMatches:0,wrongDayRemovedRows:0,wrongDayIdentityRejectedRows:0,fetches:[],policy:{exactProviderIdOnly:true,authoritativeEventDayOnly:true,teamIdentityRequired:true,homeAwayOrientationRequired:true,crossDayStatusPromotion:false,heuristicFinalPromotion:false}}});
 const saved=bytes(before),current=bytes(after),savedSha256=hash(saved),currentSha256=hash(current);
 const audit=JSON.parse(f.auditBytes);audit.changedFiles=1;audit.files=[{path,qualified:legacy,savedSha256,currentSha256,sourceBindings:[{canonicalId:id,provider:'espn',exactArchivedBinding:true}],fieldDiff:{fixtures:[{path:[id,'status']},{path:[id,'scoreHome']},{path:[id,'scoreAway']},{path:[id,'lastSeenAt']}],envelope:[{path:['sourceMeta']}],fixtureOrderChanged:false}}];
 f.auditBytes=bytes(audit);f.readSaved=()=>saved;f.readCurrent=()=>current;
 const common={reconciliationSha256:hash(f.auditBytes)};
 f.espnBytes=bytes({...JSON.parse(f.espnBytes),...common,rows:legacy?[]:[{path,canonicalId:id,savedSha256,currentSha256,boundedTruthQualified:!held,decision:held?'HOLD':'EXACT_TERMINAL_BUNDLE',publicationAuthorized:false}]});
 f.flashscoreBytes=bytes({...JSON.parse(f.flashscoreBytes),...common});
 f.coverageBytes=bytes(buildReplayCoverage(f));f.lineageBytes=bytes({...JSON.parse(f.lineageBytes),coverageSha256:hash(f.coverageBytes)});
 return f;
}
test('nonempty bounded rows plus envelope allow runner-only admission',()=>{const r=unifyReplayAdmission(changedFixture());assert.equal(r.files[0].decision,'BOUNDED_ROWS_AND_ENVELOPE');assert.equal(r.runnerReplayAuthorized,true);assert.equal(r.publicationAuthorized,false);assert.equal(r.canonicalWriteAuthorized,false)});
test('one unresolved row denies entire runner inventory',()=>{const r=unifyReplayAdmission(changedFixture({held:true}));assert.equal(r.summary.held,1);assert.equal(r.runnerReplayAuthorized,false);assert.equal(r.files[0].decision,'HOLD')});
test('false legacy positive must survive independent legacy qualifier',()=>assert.throws(()=>unifyReplayAdmission(changedFixture({legacy:true}))));
test('qualified report cannot be reused after current canonical mutation',()=>{const f=changedFixture();const raw=JSON.parse(f.readCurrent());raw.fixtures[0].scoreHome=9;f.readCurrent=()=>bytes(raw);assert.throws(()=>unifyReplayAdmission(f))});
test('missing changed inventory entry cannot silently pass',()=>{const f=changedFixture();f.inventory=['data/canonical-fixtures/2026-11-29/other.1.json'];assert.throws(()=>unifyReplayAdmission(f))});
