import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {auditGlobalHistoryCoverage} from './audit-global-history-coverage.js';
import {appendFinalizedDayToHistory,buildHistoryDayFromTruth} from './append-finalized-day-to-history.js';
import {buildCurrentSeasonIndexes} from './build-current-season-indexes.js';
import {getProjectRoot} from '../storage/data-root.js';

const root=getProjectRoot(), evidence=path.join(root,'.production-evidence');
const out=path.resolve(process.argv[2]||'');
const git=(cwd,args)=>execFileSync('git',['-C',cwd,...args],{encoding:'utf8',maxBuffer:128*1024*1024}).trim();
const pinned='58a3ae0ed56abe2ab770f7d61a7ba3461e54267f', dayKey='2026-12-15';
assert.equal(process.env.GITHUB_ACTIONS,'true','ISOLATED_CI_ONLY');
assert(process.env.RUNNER_TEMP&&out.startsWith(path.resolve(process.env.RUNNER_TEMP)+path.sep),'RUNNER_ARTIFACT_ROOT_REQUIRED');
assert.equal(git(evidence,['rev-parse','HEAD']),pinned);
assert.equal(git(evidence,['status','--porcelain']),'');
const save=(name,value)=>fs.writeFileSync(path.join(out,name),JSON.stringify(value,null,2)+'\n');
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
const manifest=(dir,base=dir)=>{
  const result={};
  if(!fs.existsSync(dir))return result;
  for(const entry of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
    const file=path.join(dir,entry.name);
    assert(!entry.isSymbolicLink(),'SYMLINK_IN_EVIDENCE');
    if(entry.isDirectory())Object.assign(result,manifest(file,base));
    else if(entry.isFile())result[path.relative(base,file)]=digest(fs.readFileSync(file));
    else throw Error('UNSUPPORTED_EVIDENCE_FILE');
  }
  return result;
};
const data=path.join(root,'data'), baseline=manifest(path.join(evidence,'data'));
assert.deepEqual(manifest(data),baseline,'PINNED_DATA_COPY_MISMATCH');
const codeCommit=git(root,['rev-parse','HEAD']);
const id=r=>r.canonicalId||r.matchId||r.id;
const readHistory=()=>{
  const result=new Map(),dir=path.join(data,'history');
  for(const name of fs.readdirSync(dir).filter(n=>/^\d{4}-\d{4}\.json$/.test(n)).sort()){
    const doc=JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'));
    for(const day of doc.days||[])for(const row of day.rows||[]){
      const key=JSON.stringify([doc.season,day.dayKey,id(row)]);
      const list=result.get(key)||[];list.push(JSON.stringify(row));result.set(key,list);
    }
  }
  return result;
};
const audit=()=>auditGlobalHistoryCoverage({dayKey,root,write:false,verifyTruth:true,lookAheadDays:7});
const gapReason='VERIFIED_CANONICAL_RESULT_NOT_IN_HISTORY';
const before=audit();
assert.equal(before.coverageFunnel.identityReadViewRootBound,true,'RUNTIME_ROOT_NOT_BOUND');
assert.equal(before.readErrors.length,0,'BASELINE_READ_ERRORS');
const oldHistory=readHistory(), groups=new Map();
for(const gap of before.gaps.filter(g=>g.reason===gapReason)){
  assert(/^\d{4}-\d{2}-\d{2}$/.test(gap.dayKey)&&gap.dayKey<dayKey&&gap.id,'INVALID_RECOVERY_TARGET');
  const group=groups.get(gap.dayKey)||{dayKey:gap.dayKey,season:gap.season,ids:new Set()};
  assert.equal(group.season,gap.season);group.ids.add(gap.id);groups.set(gap.dayKey,group);
}
const tasks=[...groups.values()].sort((a,b)=>a.dayKey.localeCompare(b.dayKey)).map(t=>({...t,ids:[...t.ids].sort()}));
assert(tasks.length>0,'NO_NATURAL_RECOVERY_TARGETS');
save('before.json',{codeCommit,evidenceCommit:pinned,metrics:before.metrics,admission:before.wholeDayAdmissionAudit,consumerDiagnostics:before.consumerDiagnostics,gaps:before.gaps});
save('all-day-repair-plan.json',tasks);
const attempts=[], seasons=new Set();
for(const task of tasks){
  const result=await appendFinalizedDayToHistory(task.dayKey,{recoveryMatchIds:task.ids});
  attempts.push({dayKey:task.dayKey,season:task.season,requested:task.ids,ok:result.ok,reason:result.reason||null,rowsWritten:result.rowsWritten||0,errors:result.errors||[],admissionDispositions:result.admissionDispositions||[]});
  if(result.rowsWritten>0)seasons.add(task.season);
  save('attempts.json',attempts);
}
const afterHistory=readHistory();
for(const [key,rows] of oldHistory)assert.deepEqual(afterHistory.get(key),rows,'EXISTING_HISTORY_ROW_CHANGED '+key);
const requested=new Map(tasks.flatMap(t=>t.ids.map(id=>[JSON.stringify([t.season,t.dayKey,id]),t])));
const additions=[...afterHistory].filter(([key])=>!oldHistory.has(key));
for(const [key,rows] of additions){assert(requested.has(key),'UNREQUESTED_HISTORY_ADDITION '+key);assert.equal(rows.length,1,'DUPLICATE_RECOVERY_ROW '+key);}
save('admitted-history.json',additions.map(([key,rows])=>({key:JSON.parse(key),row:JSON.parse(rows[0])})));
const rebuilds=[];
for(const season of [...seasons].sort()){
  const result=await buildCurrentSeasonIndexes({season,dayKey});
  rebuilds.push(result);save('rebuilds.json',rebuilds);assert.equal(result.ok,true,'INDEX_REBUILD_FAILED '+season);
}
const after=audit();
save('after.json',{metrics:after.metrics,admission:after.wholeDayAdmissionAudit,consumerDiagnostics:after.consumerDiagnostics,gaps:after.gaps});
const afterGapKeys=new Set(after.gaps.filter(g=>g.reason===gapReason).map(g=>JSON.stringify([g.season,g.dayKey,g.id])));
const dispositions=[...requested].map(([key])=>({key:JSON.parse(key),status:afterGapKeys.has(key)?'HOLD_STILL_MISSING':afterHistory.has(key)?'PRESENT_IN_HISTORY':'HOLD_LINEAGE_REVIEW'}));
save('target-dispositions.json',dispositions);
const admissionByKey=new Map();
for(const attempt of attempts){
  assert.equal(attempt.admissionDispositions.length,attempt.requested.length,'ADMISSION_RECEIPT_COUNT_MISMATCH');
  const expected=new Set(attempt.requested);
  for(const entry of attempt.admissionDispositions){
    assert(expected.delete(entry.id),'UNEXPECTED_OR_DUPLICATE_ADMISSION_ID');
    admissionByKey.set(JSON.stringify([attempt.season,attempt.dayKey,entry.id]),entry);
  }
  assert.equal(expected.size,0);
}
const residual=dispositions.filter(d=>d.status!=='PRESENT_IN_HISTORY').map(d=>({...d,admission:admissionByKey.get(JSON.stringify(d.key))}));
assert(residual.every(d=>d.admission?.status==='HOLD'),'UNEXPLAINED_RESIDUAL');
const residualReasons={};
for(const d of residual)residualReasons[d.admission.reason]=(residualReasons[d.admission.reason]||0)+1;
save('residual-admission-evidence.json',{rows:residual,reasonCounts:residualReasons,applicationAuthorized:false});
// Independently compare every withheld occurrence against the actual stored
// conflicting rows. A matching pair alone does not establish event identity.
const builds=new Map(), storedById=new Map();
for(const [key,rows] of afterHistory){
  const [season,day,id]=JSON.parse(key);
  for(const raw of rows){
    const claims=storedById.get(id)||[];
    claims.push({season,day,row:JSON.parse(raw),rowSha256:digest(Buffer.from(raw))});
    storedById.set(id,claims);
  }
}
const factTime=r=>Number.isFinite(r?.kickoff_ms)?r.kickoff_ms:Date.parse(r?.kickoff||r?.kickoffUtc);
const facts=r=>({id:id(r),leagueSlug:r.leagueSlug,homeTeam:r.homeTeam,awayTeam:r.awayTeam,kickoffMs:factTime(r),scoreHome:r.scoreHome,scoreAway:r.scoreAway,status:r.status});
const overlapReviews=[];
for(const item of residual){
  const [season,day,targetId]=item.key;
  if(!['SAME_DAY_IDENTITY_OVERLAP','ADJACENT_DAY_IDENTITY_OVERLAP'].includes(item.admission.reason))continue;
  if(!builds.has(day))builds.set(day,buildHistoryDayFromTruth(day));
  const targets=(builds.get(day).rows||[]).filter(r=>id(r)===targetId);
  const otherIds=[...new Set(item.admission.otherMatchIds||item.admission.conflicts?.map(c=>c.otherMatchId)||[])];
  const claims=otherIds.flatMap(otherId=>(storedById.get(otherId)||[]).filter(c=>c.season===season&&Math.abs(Date.parse(c.day)-Date.parse(day))<=86400000));
  const candidate=targets.length===1?targets[0]:null;
  const comparisons=claims.map(c=>{
    const a=candidate,b=c.row;
    const validScore=r=>[r.scoreHome,r.scoreAway].every(n=>Number.isSafeInteger(n)&&n>=0);
    const exactNames=!!a&&a.homeTeam===b.homeTeam&&a.awayTeam===b.awayTeam;
    const exactScore=!!a&&validScore(a)&&validScore(b)&&a.scoreHome===b.scoreHome&&a.scoreAway===b.scoreAway;
    const exactTime=!!a&&Number.isFinite(factTime(a))&&factTime(a)===factTime(b);
    const exactCompetition=!!a&&a.leagueSlug===b.leagueSlug;
    const exactStatus=!!a&&a.status===b.status;
    return {stored: facts(b),storedDay:c.day,storedRowSha256:c.rowSha256,exactNames,exactScore,exactTime,exactCompetition,exactStatus,kickoffDeltaMs:a&&Number.isFinite(factTime(a))&&Number.isFinite(factTime(b))?factTime(a)-factTime(b):null};
  });
  const c=comparisons[0];
  const category=targets.length!==1||claims.length!==1||otherIds.length!==1?'AMBIGUOUS_OR_MISSING_OCCURRENCE':!c.exactCompetition?'COMPETITION_CONFLICT':!c.exactScore?'SCORE_CONFLICT':!c.exactStatus?'TERMINAL_STATUS_CONFLICT':!c.exactTime?'KICKOFF_DIFFERENCE_REQUIRES_AUTHORITY':!c.exactNames?'TEAM_ALIAS_REQUIRES_AUTHORITY':'EXACT_FACT_OTHER_ID_REQUIRES_LINEAGE';
  overlapReviews.push({key:item.key,category,admissionReason:item.admission.reason,target:candidate?facts(candidate):null,targetCount:targets.length,otherIds,comparisons,applicationAuthorized:false});
}
assert.equal(overlapReviews.length,residual.filter(r=>['SAME_DAY_IDENTITY_OVERLAP','ADJACENT_DAY_IDENTITY_OVERLAP'].includes(r.admission.reason)).length);
const overlapReasonCounts={};
for(const r of overlapReviews)overlapReasonCounts[r.category]=(overlapReasonCounts[r.category]||0)+1;
save('overlap-fact-review.json',{rows:overlapReviews,reasonCounts:overlapReasonCounts,applicationAuthorized:false,identityAuthorityPromoted:false});
// Qualify existing finalized identity bindings, never infer authority from
// name similarity or from equal score/time alone. This is read-only.
const {getProductionIdentityResolverRuntime}=await import('../core/production-identity-resolver-runtime.js');
const {sameSquadMarkers}=await import('../core/team-identity.js');
const identityRuntime=getProductionIdentityResolverRuntime();
const aliasReviews=[];
const resolve=(slug,alias)=>{
  const r=identityRuntime.resolver.resolveTeamReference({leagueSlug:slug,alias});
  return {ok:r?.ok===true,globalClubId:r?.ok===true?r.globalClubId:null,status:r?.status||null};
};
for(const review of overlapReviews.filter(r=>r.category==='TEAM_ALIAS_REQUIRES_AUTHORITY')){
  const a=review.target,b=review.comparisons[0].stored;
  const sides=['home','away'].map(side=>{
    const left=a[side+'Team'],right=b[side+'Team'];
    const l=resolve(a.leagueSlug,left),r=resolve(a.leagueSlug,right);
    const squadParity=sameSquadMarkers(left,right);
    const exactLabel=left===right;
    const equalGlobal=!!(l.ok&&r.ok&&l.globalClubId&&l.globalClubId===r.globalClubId);
    const conflictingGlobal=!!(l.ok&&r.ok&&l.globalClubId&&r.globalClubId&&l.globalClubId!==r.globalClubId);
    return {side,left,right,l,r,squadParity,exactLabel,equalGlobal,conflictingGlobal,qualified:squadParity&&!conflictingGlobal&&(exactLabel||equalGlobal)};
  });
  const distinctTeams=!(sides[0].l.ok&&sides[1].l.ok&&sides[0].l.globalClubId===sides[1].l.globalClubId)&&!(sides[0].r.ok&&sides[1].r.ok&&sides[0].r.globalClubId===sides[1].r.globalClubId);
  const status=sides.some(x=>x.conflictingGlobal||!x.squadParity)||!distinctTeams?'HOLD_IDENTITY_CONFLICT':sides.every(x=>x.qualified)?'EXISTING_TEAM_AUTHORITY_MATCH_EVENT_LINEAGE_NOT_CERTIFIED':'HOLD_TEAM_AUTHORITY_MISSING';
  aliasReviews.push({key:review.key,storedId:b.id,sides,distinctTeams,status,applicationAuthorized:false});
}
assert.equal(aliasReviews.length,overlapReasonCounts.TEAM_ALIAS_REQUIRES_AUTHORITY||0);
const aliasAuthorityCounts={};
for(const r of aliasReviews)aliasAuthorityCounts[r.status]=(aliasAuthorityCounts[r.status]||0)+1;
save('existing-team-authority-review.json',{rows:aliasReviews,counts:aliasAuthorityCounts,identityArtifactHashes:identityRuntime.hashes,applicationAuthorized:false,eventLineageCertified:false});
// Numeric legacy identifiers are hypotheses, not proof of provider origin.
const nativeClaims=new Map(),canonicalClaims=new Map();
const canonicalDir=path.join(data,'canonical-fixtures');
for(const day of fs.readdirSync(canonicalDir).filter(d=>/^\d{4}-\d{2}-\d{2}$/.test(d)).sort()){
  for(const name of fs.readdirSync(path.join(canonicalDir,day)).filter(n=>n.endsWith('.json')).sort()){
    const doc=JSON.parse(fs.readFileSync(path.join(canonicalDir,day,name),'utf8'));
    for(const row of doc.fixtures||[]){
      const claim={day,row};
      const list=canonicalClaims.get(row.canonicalId)||[];list.push(claim);canonicalClaims.set(row.canonicalId,list);
      const ids=[row.providerIds?.espn,row.source==='espn'?(row.sourceMatchId||row.sourceId):null].filter(v=>v!==null&&v!==undefined&&String(v).length).map(String);
      for(const native of new Set(ids)){const rows=nativeClaims.get(native)||[];rows.push(claim);nativeClaims.set(native,rows);}
    }
  }
}
const eventReviews=[];
for(const review of overlapReviews){
  const [season,day,targetId]=review.key;
  const stored=review.comparisons.length===1?review.comparisons[0].stored:null;
  const candidates=canonicalClaims.get(targetId)||[];
  const legacy=stored&&/^\d+$/.test(String(stored.id))?String(stored.id):null;
  const claims=legacy?(nativeClaims.get(legacy)||[]):[];
  const target=candidates.length===1?candidates[0]:null;
  const uniqueNative=!!target&&claims.length===1&&claims[0].row.canonicalId===targetId&&claims[0].day===day;
  const exactFacts=!!stored&&!!review.target&&review.comparisons[0].exactCompetition&&review.comparisons[0].exactScore&&review.comparisons[0].exactTime&&review.comparisons[0].exactStatus;
  const status=!legacy?'HOLD_LEGACY_PROVIDER_UNBOUND':!uniqueNative?'HOLD_NATIVE_EVENT_NOT_UNIQUE_OR_UNBOUND':!exactFacts?'HOLD_EVENT_FACT_CONFLICT':'EXACT_NATIVE_EVENT_CLAIM_REVIEW_REQUIRED';
  eventReviews.push({key:review.key,legacyId:legacy,canonicalClaimCount:candidates.length,nativeClaimCount:claims.length,nativeClaimIds:claims.map(c=>({id:c.row.canonicalId,day:c.day})),uniqueNative,exactFacts,status,applicationAuthorized:false});
}
const eventAuthorityCounts={};
for(const row of eventReviews)eventAuthorityCounts[row.status]=(eventAuthorityCounts[row.status]||0)+1;
save('native-event-lineage-review.json',{rows:eventReviews,counts:eventAuthorityCounts,applicationAuthorized:false});
// Check actual rebuilt index entries for every admitted history row, not
// merely aggregate counts. Retain all nonexact/ambiguous cases as holds.
const indexBySeason=new Map();
for(const season of [...seasons].sort()){
  const maps={team:new Map(),matchup:new Map()};
  for(const [kind,map] of [['team-form',maps.team],['matchups',maps.matchup]]){
    const doc=JSON.parse(fs.readFileSync(path.join(data,'history-index',kind,season+'.json'),'utf8'));
    for(const [entryKey,entry] of Object.entries(doc)){
      for(const row of entry.matches||entry.lastMatches||[]){
        const key=String(id(row)||'');
        if(!key)continue;
        const refs=map.get(key)||[];refs.push({entryKey,row});map.set(key,refs);
      }
    }
  }
  indexBySeason.set(season,maps);
}
const readback=[];
for(const [key,rows] of additions){
  const [season,day,targetId]=JSON.parse(key),expected=JSON.parse(rows[0]),maps=indexBySeason.get(season);
  const team=maps?.team.get(String(targetId))||[],matchup=maps?.matchup.get(String(targetId))||[];
  const sameFacts=r=>r.leagueSlug===expected.leagueSlug&&r.status===expected.status&&Number.isFinite(factTime(r))&&factTime(r)===factTime(expected)&&[r.scoreHome,r.scoreAway,expected.scoreHome,expected.scoreAway].every(n=>Number.isSafeInteger(n)&&n>=0)&&r.scoreHome===expected.scoreHome&&r.scoreAway===expected.scoreAway;
  const exactNames=r=>r.homeTeam===expected.homeTeam&&r.awayTeam===expected.awayTeam;
  const validTeam=team.filter(x=>sameFacts(x.row)&&exactNames(x.row));
  const validMatchup=matchup.filter(x=>sameFacts(x.row)&&exactNames(x.row));
  const sides=validTeam.map(x=>x.row.isHome);
  const exact=team.length===2&&validTeam.length===2&&new Set(team.map(x=>x.entryKey)).size===2&&sides.includes(true)&&sides.includes(false)&&matchup.length===1&&validMatchup.length===1;
  const status=exact?'EXACT_RAW_INDEX_MEMBERSHIP':!team.length&&!matchup.length?'HOLD_INDEX_ID_NOT_FOUND':'HOLD_INDEX_FACT_OR_ALIAS_REVIEW';
  readback.push({key:JSON.parse(key),status,teamEntries:team.map(x=>({entryKey:x.entryKey,facts:facts(x.row),isHome:x.row.isHome})),matchupEntries:matchup.map(x=>({entryKey:x.entryKey,facts:facts(x.row)}))});
}
assert.equal(readback.length,additions.length);
const indexReadbackCounts={};
for(const row of readback)indexReadbackCounts[row.status]=(indexReadbackCounts[row.status]||0)+1;
save('admitted-index-readback.json',{rows:readback,counts:indexReadbackCounts,actualEngineReadbackCertified:false});
// The index builder intentionally preserves legacy stable IDs. Check explicit
// source/legacy references in both indexes, with strict fact parity, rather
// than treating every absent primary ID as lost history.
const lineageIndexes=new Map();
for(const season of [...seasons].sort()){
  const maps={team:new Map(),matchup:new Map()};
  for(const [kind,map] of [['team-form',maps.team],['matchups',maps.matchup]]){
    const doc=JSON.parse(fs.readFileSync(path.join(data,'history-index',kind,season+'.json'),'utf8'));
    for(const [entryKey,entry] of Object.entries(doc)){
      for(const row of entry.matches||entry.lastMatches||[]){
        const refs=new Set([id(row),...(Array.isArray(row.sourceMatchIds)?row.sourceMatchIds:[]),...(Array.isArray(row.legacyMatchIds)?row.legacyMatchIds:[])].filter(Boolean).map(String));
        for(const ref of refs){const hits=map.get(ref)||[];hits.push({entryKey,row});map.set(ref,hits);}
      }
    }
  }
  lineageIndexes.set(season,maps);
}
const lineageReadback=[];
for(const [key,rows] of additions){
  const [season,day,targetId]=JSON.parse(key),expected=JSON.parse(rows[0]),maps=lineageIndexes.get(season);
  const team=maps?.team.get(String(targetId))||[],matchup=maps?.matchup.get(String(targetId))||[];
  const parity=r=>r.leagueSlug===expected.leagueSlug&&r.status===expected.status&&r.homeTeam===expected.homeTeam&&r.awayTeam===expected.awayTeam&&Number.isFinite(factTime(r))&&factTime(r)===factTime(expected)&&[r.scoreHome,r.scoreAway,expected.scoreHome,expected.scoreAway].every(n=>Number.isSafeInteger(n)&&n>=0)&&r.scoreHome===expected.scoreHome&&r.scoreAway===expected.scoreAway;
  const stableIds=new Set([...team,...matchup].map(x=>String(id(x.row)||'')));
  const exact=team.length===2&&matchup.length===1&&stableIds.size===1&&!stableIds.has('')&&new Set(team.map(x=>x.entryKey)).size===2&&team.some(x=>x.row.isHome===true)&&team.some(x=>x.row.isHome===false)&&[...team,...matchup].every(x=>parity(x.row));
  const stableId=stableIds.size===1?[...stableIds][0]:null;
  const status=exact?(stableId===String(targetId)?'EXACT_PRIMARY_INDEX_ID':'EXACT_EXPLICIT_INDEX_LINEAGE'):!team.length&&!matchup.length?'HOLD_NO_INDEX_REFERENCE':'HOLD_INDEX_REFERENCE_OR_FACT_CONFLICT';
  lineageReadback.push({key:JSON.parse(key),status,stableId,teamCount:team.length,matchupCount:matchup.length,stableIds:[...stableIds],teamEntries:team.map(x=>({entryKey:x.entryKey,facts:facts(x.row),isHome:x.row.isHome})),matchupEntries:matchup.map(x=>({entryKey:x.entryKey,facts:facts(x.row)}))});
}
assert.equal(lineageReadback.length,additions.length);
const lineageReadbackCounts={};
for(const row of lineageReadback)lineageReadbackCounts[row.status]=(lineageReadbackCounts[row.status]||0)+1;
save('admitted-index-lineage-readback.json',{rows:lineageReadback,counts:lineageReadbackCounts,actualEngineReadbackCertified:false,applicationAuthorized:false});
const beforeReplay=manifest(path.join(data,'history'));
const replay=[];
for(const task of tasks){
  const result=await appendFinalizedDayToHistory(task.dayKey,{recoveryMatchIds:task.ids});
  replay.push({dayKey:task.dayKey,rowsWritten:result.rowsWritten||0,ok:result.ok,reason:result.reason||null});
  assert.equal(result.rowsWritten||0,0,'REPLAY_ADDED_HISTORY');
}
assert.deepEqual(manifest(path.join(data,'history')),beforeReplay,'REPLAY_CHANGED_HISTORY_BYTES');
save('replay.json',replay);
const current=manifest(data);
const changed=[...new Set([...Object.keys(baseline),...Object.keys(current)])].filter(k=>baseline[k]!==current[k]).sort();
save('write-set.json',changed);
assert(changed.every(k=>/^(history|history-index|history-foundation|history-recovery-journal)\//.test(k)),'PROTECTED_DATA_CHANGED');
assert.deepEqual(manifest(path.join(evidence,'data')),baseline,'EVIDENCE_TREE_CHANGED');
assert.equal(git(evidence,['status','--porcelain']),'');
const receipt={status:'ISOLATED_UNIVERSAL_RECOVERY_EXECUTED_REMAINING_HOLDS_NOT_CERTIFIED',codeCommit,evidenceCommit:pinned,requestedDays:tasks.length,requestedRows:requested.size,residualReasons,overlapReasonCounts,aliasAuthorityCounts,eventAuthorityCounts,indexReadbackCounts,lineageReadbackCounts,addedRows:additions.length,remainingMissing:dispositions.filter(d=>d.status==='HOLD_STILL_MISSING').length,lineageHolds:dispositions.filter(d=>d.status==='HOLD_LINEAGE_REVIEW').length,rebuiltSeasons:[...seasons],beforeMetrics:before.metrics,afterMetrics:after.metrics,replayHistoryByteIdentical:true,existingHistoryPreserved:true,protectedDataUnchanged:true,productionWrites:0,applicationAuthorized:false,actualEngineReadbackCertified:false,fullCoverageCertified:false};
save('receipt.json',receipt);console.log(JSON.stringify(receipt));
assert(additions.length>0,'NO_NATURAL_ADDITIONS');
