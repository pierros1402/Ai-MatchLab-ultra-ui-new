import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { getProjectRoot } from '../storage/data-root.js';
import { LEAGUES_COVERAGE } from '../../workers/_shared/leagues-coverage.js';
import { currentSeason, seasonBefore } from '../core/season.js';
import { archiveSeasonLabels } from '../core/season-model.js';
import { buildVerifiedHistoryDay } from './append-finalized-day-to-history.js';
import { diagnoseValueRecentSample } from '../core/value-engine-v1.js';
import { censusHistoryCoverage } from '../core/global-history-coverage.js';
import { canonicalFixturesForDay } from '../core/day-fixture-universe.js';
import { overlayProductionEvidenceDocumentReadView } from '../core/production-evidence-identity-overlay.js';
import {getProductionIdentityResolver} from '../core/production-identity-resolver-runtime.js';

export function auditGlobalHistoryCoverage({dayKey,root=getProjectRoot(),write=false,phase='audit',lookAheadDays=1,verifyTruth=true}={}) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(dayKey||'')||!['before','after','audit'].includes(phase)
    || !Number.isInteger(lookAheadDays)||lookAheadDays<0||lookAheadDays>14)throw Error('INVALID_GLOBAL_COVERAGE_SCOPE');
  const now=new Date(`${dayKey}T12:00Z`), season=currentSeason(now), seasons=[season,seasonBefore(season)];
  const readErrors=[],provenance=[];
  const load=(relative,optional=false)=>{
    const file=path.join(root,relative);
    if(!fs.existsSync(file)){if(!optional)readErrors.push({path:relative,reason:'FILE_MISSING'});return null;}
    try{
      const bytes=fs.readFileSync(file);
      provenance.push({path:relative.replaceAll('\\','/'),bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')});
      return JSON.parse(bytes.toString('utf8'));
    }catch(error){readErrors.push({path:relative,reason:error.message});return null;}
  };
  const files=relative=>{
    const dir=path.join(root,relative);
    return fs.existsSync(dir)?fs.readdirSync(dir,{withFileTypes:true}).filter(e=>e.isFile()&&e.name.endsWith('.json')).map(e=>e.name).sort():[];
  };
  const indexes={},consumerIndexes={},indexAvailability={},history=[],archive=[],verifiedCanonical=[],fixtures=[];
  for(const label of seasons){
    indexes[label]={};consumerIndexes[label]={};indexAvailability[label]={};
    for(const [i,kind] of ['team-form','league-form','matchups'].entries()){
      const key=['teamForm','leagueForm','matchups'][i],relative=`data/history-index/${kind}/${label}.json`;
      const loaded=load(relative,true),raw=loaded||{};
      indexes[label][key]=raw;
      indexAvailability[label][key]=loaded!==null&&typeof loaded==='object'&&!Array.isArray(loaded);
      try{consumerIndexes[label][key]=overlayProductionEvidenceDocumentReadView(raw);}
      catch(error){
        // Mirror the real Value read boundary's empty fallback, while exposing
        // the identity failure instead of certifying the raw store as usable.
        consumerIndexes[label][key]={};indexAvailability[label][key]=false;
        readErrors.push({path:relative,reason:error.code||error.message,details:error.details||null});
      }
    }
    const doc=load(`data/history/${label}.json`,true);
    if(doc){if(!Array.isArray(doc.days))readErrors.push({path:`data/history/${label}.json`,reason:'HISTORY_SHAPE_INVALID'});
      else history.push({season:label,rows:doc.days.flatMap(d=>d.rows||[])});}
  }
  for(const meta of LEAGUES_COVERAGE){
    for(const name of files(`data/history-archive/${meta.slug}`)){
      const doc=load(`data/history-archive/${meta.slug}/${name}`);
      if(!doc)continue;
      const rows=Array.isArray(doc)?doc:doc.rows||doc.matches;
      if(!Array.isArray(rows)){readErrors.push({path:`data/history-archive/${meta.slug}/${name}`,reason:'ARCHIVE_SHAPE_INVALID'});continue;}
      archive.push({slug:meta.slug,season:name.slice(0,-5),rows});
    }
  }
  const canonicalRoot=path.join(root,'data/canonical-fixtures');
  const days=fs.existsSync(canonicalRoot)?fs.readdirSync(canonicalRoot).filter(d=>/^\d{4}-\d{2}-\d{2}$/.test(d)).sort():[];
  const lastDay=new Date(+now+lookAheadDays*86400000).toISOString().slice(0,10);
  // Absence of a canonical day inventory is not evidence of zero fixtures.
  const prospectiveInventory=Array.from({length:lookAheadDays+1},(_,offset)=>{
    const date=new Date(+now+offset*86400000).toISOString().slice(0,10);
    const present=days.includes(date);
    const canonicalFiles=present?files(`data/canonical-fixtures/${date}`):[];
    return {dayKey:date,canonicalFileCount:canonicalFiles.length,
      status:!present?'DAY_INVENTORY_MISSING':!canonicalFiles.length?'DAY_INVENTORY_EMPTY':'DAY_INVENTORY_PRESENT'};
  });
  const truthDays=[];
  for(const day of days){
    const relevant=seasons.includes(currentSeason(new Date(`${day}T12:00Z`)));
    if(!relevant||day>lastDay)continue;
    let canonicalRows=files(`data/canonical-fixtures/${day}`).flatMap(name=>{
      const doc=load(`data/canonical-fixtures/${day}/${name}`);
      if(!Array.isArray(doc?.fixtures)){readErrors.push({path:`data/canonical-fixtures/${day}/${name}`,reason:'CANONICAL_SHAPE_INVALID'});return [];}
      return doc.fixtures;
    });
    if(path.resolve(root)===path.resolve(getProjectRoot())){
      try{canonicalRows=canonicalFixturesForDay(day);}
      catch(error){readErrors.push({path:`data/canonical-fixtures/${day}`,reason:error.message});canonicalRows=[];}
    }
    if(day>=dayKey)fixtures.push(...canonicalRows);
    if(verifyTruth&&day<dayKey){
      const finalResultRows=files(`data/final-results/${day}`).map(name=>load(`data/final-results/${day}/${name}`)).filter(Boolean);
      const result=buildVerifiedHistoryDay({dayKey:day,canonicalRows,finalResultRows});
      verifiedCanonical.push({dayKey:day,season:result.season,rows:result.rows});
      truthDays.push({dayKey:day,ok:result.ok,reason:result.reason,errors:result.errors,acceptedRows:result.rows.length,
        canonicalPlayedFinalCount:result.canonicalPlayedFinalCount,verifiedFinalCount:result.verifiedFinalCount,
        acceptedIds:result.rows.map(row=>row.id),
        wholeDayAdmissionBlocked:!result.ok&&result.rows.length>0,
        potentiallyStrandedVerifiedRows:!result.ok?result.rows.length:0});
    }
  }
  const consumerDiagnostics=fixtures.map(fixture=>{
    const identity={id:fixture.canonicalId||fixture.matchId||fixture.id,
      leagueSlug:fixture.leagueSlug,homeTeam:fixture.homeTeam,awayTeam:fixture.awayTeam};
    try{return {...identity,...diagnoseValueRecentSample(fixture,consumerIndexes[season],season)};}
    catch(error){readErrors.push({...identity,reason:error.message});return {...identity,ok:false,reason:'CONSUMER_DIAGNOSTIC_FAILED'};}
  });
  const identityCache=new Map(),resolver=getProductionIdentityResolver();
  const resolveTeamIdentity=(slug,alias)=>{const key=slug+'\0'+alias;if(!identityCache.has(key)){const r=resolver.resolveTeamReference({leagueSlug:slug,alias});identityCache.set(key,r.ok?'global:'+r.globalClubId:null);}return identityCache.get(key);};
  const report=censusHistoryCoverage({seasons,archive,history,verifiedCanonical,indexes,fixtures,consumerDiagnostics,readErrors,resolveTeamIdentity});
  Object.assign(report,{dayKey,phase,seasons,truthDays,provenance,lookAheadDays,prospectiveInventory,
    prospectiveInventoryComplete:prospectiveInventory.every(row=>row.status==='DAY_INVENTORY_PRESENT'),
    requiredArchiveSeasons:Object.fromEntries(LEAGUES_COVERAGE.map(meta=>[meta.slug,archiveSeasonLabels(meta.slug,5,now)])),
    missingRequiredArchiveFiles:LEAGUES_COVERAGE.flatMap(meta=>archiveSeasonLabels(meta.slug,5,now)
      .filter(label=>!archive.some(doc=>doc.slug===meta.slug&&doc.season===label))
      .map(label=>({slug:meta.slug,season:label,providerAvailability:'NOT_YET_VERIFIED'}))),
    truthValidationScope:verifyTruth?'ALL_OBSERVED_CANONICAL_DAYS_IN_CURRENT_AND_PREVIOUS_GLOBAL_SEASONS':'NOT_RUN',
    generatedAt:new Date().toISOString()});
  // Diagnostic-only funnel. Existing observed inventories do not establish an
  // official schedule, nor does index membership establish actual Engine use.
  const registry=load('data/competition-format-registry/registry.v1.json',true);
  const scope=new Map();
  const bucket=(slug,label,phaseKey)=>{
    const key=JSON.stringify([slug,label,phaseKey]);
    if(!scope.has(key))scope.set(key,{slug,season:label,phase:phaseKey,expected:null,expectedStatus:'UNKNOWN',observedArchiveRows:0,observedVerifiedRows:0,verifiedMissingTeamIndex:0,verifiedMissingMatchupIndex:0,engineReadStatus:'UNKNOWN',matches:[]});
    return scope.get(key);
  };
  const labelsFor=slug=>[...new Set([...archiveSeasonLabels(slug,5,now),...archiveSeasonLabels(slug,1,now)])];
  for(const meta of LEAGUES_COVERAGE){
    const labels=new Set([...labelsFor(meta.slug),...archive.filter(d=>d.slug===meta.slug).map(d=>d.season)]);
    const contracts=(registry?.contracts||[]).filter(c=>c.competition?.slug===meta.slug);
    for(const label of labels){
      const exact=contracts.filter(c=>c.season?.reference===label);
      const phases=exact.length===1&&exact[0].authority?.scopes?.includes('PHASE_STRUCTURE')?exact[0].tableModel?.phases||[]:[];
      for(const p of phases)bucket(meta.slug,label,p.key);
      bucket(meta.slug,label,'UNKNOWN');
    }
  }
  for(const doc of archive)for(const row of doc.rows){
    // No implicit mapping from global season or round number to official phase.
    const b=bucket(doc.slug,doc.season,'UNKNOWN');
    b.observedArchiveRows++;
  }
  const indexMaps=new Map();
  for(const label of seasons){
    const team=new Map(),matchup=new Map();
    for(const [kind,target] of [['teamForm',team],['matchups',matchup]])for(const [entryKey,entry] of Object.entries(consumerIndexes[label]?.[kind]||{})){
      for(const row of entry.matches||entry.lastMatches||[]){
        for(const id of [row.canonicalId||row.matchId||row.id,...(row.sourceMatchIds||[]),...(row.legacyMatchIds||[])].filter(Boolean)){
          const refs=target.get(id)||[];refs.push({entryKey,row});target.set(id,refs);
        }
      }
    }
    indexMaps.set(label,{team,matchup});
  }
  const score=value=>value!==null&&value!==undefined&&String(value).trim()!==''&&Number.isSafeInteger(Number(value))&&Number(value)>=0?Number(value):null;
  const kickoff=row=>Number(row.kickoff_ms)||Date.parse(row.kickoffUtc||row.kickoff);
  const factEqual=(a,b)=>a.leagueSlug===b.leagueSlug&&a.homeTeam===b.homeTeam&&a.awayTeam===b.awayTeam&&
    [a.scoreHome,a.scoreAway,b.scoreHome,b.scoreAway].every(v=>score(v)!==null)&&
    score(a.scoreHome)===score(b.scoreHome)&&score(a.scoreAway)===score(b.scoreAway)&&Number.isFinite(kickoff(a))&&kickoff(a)===kickoff(b);
  // Only actual selected IDs from the existing evaluator's read-only sample
  // selector count as selection evidence. Absence from a bounded sample is
  // not proof of missing history or a failed Engine calculation.
  const selected=new Map();
  for(const d of consumerDiagnostics)for(const side of ['home','away']){
    for(const row of d[side+'Selected']||[]){
      if(!row.canonicalId)continue;
      const refs=selected.get(row.canonicalId)||[];
      refs.push({fixtureId:d.id,side,leagueSlug:row.leagueSlug,homeTeam:row.homeTeam,awayTeam:row.awayTeam,kickoff:row.kickoff});
      selected.set(row.canonicalId,refs);
    }
  }
  for(const doc of verifiedCanonical)for(const row of doc.rows){
    const id=row.canonicalId||row.matchId||row.id;
    const b=bucket(row.leagueSlug,doc.season,'UNKNOWN'),ix=indexMaps.get(doc.season);
    const team=ix?.team.get(id)||[],matchup=ix?.matchup.get(id)||[];
    const exactTeam=team.filter(x=>factEqual(x.row,row)),exactMatchup=matchup.filter(x=>factEqual(x.row,row));
    const teamStatus=!ix||!indexAvailability[doc.season]?.teamForm?'UNKNOWN':exactTeam.length===2&&team.length===2&&new Set(exactTeam.map(x=>x.entryKey)).size===2?'TWO_EXACT_ENTRY_KEYS_OBSERVED':team.length?'INCOMPLETE_OR_CONFLICT':'MISSING';
    const matchupStatus=!ix||!indexAvailability[doc.season]?.matchups?'UNKNOWN':exactMatchup.length===1&&matchup.length===1?'EXACT_ROW_OBSERVED':matchup.length?'INCOMPLETE_OR_CONFLICT':'MISSING';
    const selectionEvidence=(selected.get(id)||[]).filter(r=>r.leagueSlug===row.leagueSlug&&r.homeTeam===row.homeTeam&&r.awayTeam===row.awayTeam&&Date.parse(r.kickoff)===kickoff(row));
    b.observedVerifiedRows++;
    if(teamStatus==='MISSING')b.verifiedMissingTeamIndex++;
    if(matchupStatus==='MISSING')b.verifiedMissingMatchupIndex++;
    b.matches.push({id,day:doc.dayKey,expectedStatus:'UNKNOWN',sourceStatus:'CANONICAL_FINAL_OBSERVED',identityStatus:'VERIFIED_HISTORY_BUILDER_ACCEPTED',verificationStatus:'VERIFIED_HISTORY_BUILDER_ACCEPTED',teamIndexStatus:teamStatus,matchupIndexStatus:matchupStatus,engineReadStatus:'UNKNOWN',sampleSelectorStatus:selectionEvidence.length?'EXACT_ID_SELECTED_BY_DIAGNOSTIC':'NOT_OBSERVED_IN_DIAGNOSTIC',selectionEvidence});
  }
  report.coverageFunnel={schema:'ai-matchlab.history-coverage-funnel.v1',expectedCompleteness:'UNKNOWN',officialScheduleCertified:false,phaseMappingCertified:false,actualEngineReadbackCertified:false,registryVersion:registry?.registryVersion||null,scopes:[...scope.values()],historicalScope:'OBSERVED_ARCHIVES_AND_EXISTING_VERIFIED_CANONICAL_SCAN',diagnosticOnly:true,sampleSelectorEvidenceOnly:true,identityReadViewRootBound:path.resolve(root)===path.resolve(getProjectRoot())};
  // A single unresolved truth error can prevent an entire day's ordinary
  // history persistence. Report its blast radius without authorizing writes.
  const historyIds=new Set(history.flatMap(doc=>doc.rows.map(row=>row.canonicalId||row.matchId||row.id).filter(Boolean)));
  const blockedDays=truthDays.filter(day=>day.wholeDayAdmissionBlocked).map(day=>({...day,
    acceptedButAbsentFromHistoryIds:day.acceptedIds.filter(id=>!historyIds.has(id))}));
  report.wholeDayAdmissionAudit={schema:'ai-matchlab.whole-day-history-admission-audit.v1',
    status:verifyTruth?'DIAGNOSTIC_ONLY':'NOT_RUN',scope:report.truthValidationScope,
    blockedDays,blockedDayCount:blockedDays.length,
    potentiallyStrandedVerifiedRows:blockedDays.reduce((n,day)=>n+day.potentiallyStrandedVerifiedRows,0),
    acceptedButAbsentFromHistoryCount:blockedDays.reduce((n,day)=>n+day.acceptedButAbsentFromHistoryIds.length,0),
    historyMembershipIsNotEngineReadback:true,productionWrites:0,applicationAuthorized:false};
  if(!verifyTruth)report.status='PARTIAL_TRUTH_SCAN_NOT_RUN';
  if(write){
    const dir=path.join(root,'data/history-coverage',dayKey);fs.mkdirSync(dir,{recursive:true});
    const target=path.join(dir,`${phase}.json`),temporary=`${target}.tmp`;
    fs.writeFileSync(temporary,JSON.stringify(report,null,2)+'\n');fs.renameSync(temporary,target);
  }
  return report;
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===path.resolve(process.argv[1])){
  const report=auditGlobalHistoryCoverage({dayKey:process.argv[2],write:process.argv.includes('--write'),
    phase:process.argv.includes('--before')?'before':process.argv.includes('--after')?'after':'audit',
    verifyTruth:!process.argv.includes('--inventory-only')});
  console.log(JSON.stringify({status:report.status,metrics:report.metrics,fullCoverageCertified:report.fullCoverageCertified}));
}
