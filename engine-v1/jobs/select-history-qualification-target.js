import fs from 'node:fs';
import path from 'node:path';
import {athensDayKey} from '../core/daykey.js';
import {effectiveLeagueSeedsForDay} from '../core/daily-league-admission.js';
import {selectTeamHistoryTargets} from '../source-discovery/team-history-researcher.js';

// Qualification only: never invent a future fixture or move the clock backwards.
// A missing day inventory or unavailable exact anchor remains an explicit HOLD.
export function selectHistoryQualificationTarget({root=process.cwd(),nowMs=Date.now(),mode='team',minLeadMs=20*60000,includeCandidates=false}={}){
  if(!['team','provider'].includes(mode)||!Number.isFinite(nowMs)||!Number.isFinite(minLeadMs)||minLeadMs<0)throw Error('INVALID_QUALIFICATION_SCOPE');
  const today=athensDayKey(new Date(nowMs));
  const read=p=>{const file=path.join(root,p);return fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):null;};
  const dir=path.join(root,'data/canonical-fixtures');
  if(!fs.existsSync(dir))return {status:'HOLD_NO_CANONICAL_INVENTORY',today};
  const maxDay=athensDayKey(new Date(nowMs+7*86400000));
  const days=fs.readdirSync(dir).filter(d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&d>=today&&d<=maxDay).sort();
  const candidates=[];
  const diagnostics={days:[],rejections:{}};
  const reject=reason=>{diagnostics.rejections[reason]=(diagnostics.rejections[reason]||0)+1;};
  for(const day of days){
    // Never read admission reports from the code checkout when qualifying
    // a separate evidence tree. Use the same root as the fixture inventory.
    const reportDir=path.join(root,'data/coverage-reports');
    const reports=fs.existsSync(reportDir)?fs.readdirSync(reportDir)
      .filter(n=>/^\d{4}-\d{2}-\d{2}\.json$/.test(n)&&n.slice(0,-5)<=day)
      .sort().map(n=>({dayKey:n.slice(0,-5),report:read('data/coverage-reports/'+n)})): [];
    const admissionDir=path.join(root,'data/competition-admission');
    const priorDays=fs.existsSync(admissionDir)?fs.readdirSync(admissionDir)
      .filter(n=>/^\d{4}-\d{2}-\d{2}\.json$/.test(n)&&n.slice(0,-5)<=day).sort():[];
    const previousArtifact=priorDays.length?read('data/competition-admission/'+priorDays.at(-1)):null;
    const enabled=new Set(effectiveLeagueSeedsForDay(day,{write:false,reports,previousArtifact}).effectiveSeeds);
    const discovery=read('data/competition-discovery/'+day+'.json');
    const readiness=read('data/value-data-readiness/'+day+'.json');
    diagnostics.days.push({day,enabledLeagues:enabled.size,discoveryPresent:!!discovery,readinessPresent:!!readiness});
    const gaps=new Set((readiness?.rows||[]).filter(r=>r.reasons?.includes('minimum_recent_sample')).map(r=>r.canonicalId));
    for(const name of fs.readdirSync(path.join(dir,day)).filter(n=>n.endsWith('.json')).sort()){
      const slug=name.slice(0,-5);
      if(!enabled.has(slug)){reject('LEAGUE_NOT_ENABLED');continue;}
      const file='data/canonical-fixtures/'+day+'/'+name;
      const doc=read(file);
      if(!Array.isArray(doc?.fixtures)){reject('INVALID_PARTITION');continue;}
      const evidence=mode==='team'?read('data/value-data-acquisition/'+day+'/'+slug+'.results.research.json'):null;
      for(const fixture of doc.fixtures){
        const native=fixture.providerIds?.flashscore;
        const kickoff=Date.parse(fixture.kickoffUtc);
        if(!/^[A-Za-z0-9]{6,16}$/.test(native||'')){reject('NATIVE_MATCH_ID_MISSING');continue;}
        if(!Number.isFinite(kickoff)||kickoff-nowMs<minLeadMs){reject('KICKOFF_OUTSIDE_LEAD_WINDOW');continue;}
        if(fixture.dayKey!==day||fixture.leagueSlug!==slug||fixture.hasConflict===true){reject('CANONICAL_SCOPE_OR_CONFLICT');continue;}
        if(doc.fixtures.filter(r=>r.providerIds?.flashscore===native).length!==1){reject('NATIVE_MATCH_ID_NOT_UNIQUE');continue;}
        let selection=null;
        if(mode==='provider'){
          if(discovery?.ok!==true||discovery.dayKey!==day||discovery.provider!=='flashscore'||!discovery.competitions?.some(r=>r.canonicalSlug===slug&&r.classification==='known_active'&&r.acquisitionEligible===true&&r.publicationEligible===true&&r.targetDaySourceIds?.includes(native))){reject('EXACT_DISCOVERY_MEMBERSHIP_MISSING');continue;}
          if(!fixture.providerTeamIds?.flashscore?.home||!fixture.providerTeamIds?.flashscore?.away){reject('NATIVE_TEAM_IDS_MISSING');continue;}
        }else{
          if(!evidence){reject('TEAM_RESEARCH_DOCUMENT_MISSING');continue;}
          selection=selectTeamHistoryTargets(evidence,[{...fixture,modelInputDiagnosis:{homeSample:0,awaySample:0}}],doc.fixtures,{},nowMs,2);
          if(selection.targets.length!==2){reject('TWO_EXACT_TEAM_ANCHORS_MISSING');continue;}
        }
        candidates.push({day,slug,native,file,fixture,fixtures:doc.fixtures,evidence,selection,deficit:gaps.has(fixture.canonicalId)});
      }
    }
  }
  candidates.sort((a,b)=>Number(b.deficit)-Number(a.deficit)||Date.parse(a.fixture.kickoffUtc)-Date.parse(b.fixture.kickoffUtc)||a.native.localeCompare(b.native));
  return candidates.length?{status:'SELECTED',today,diagnostics,candidateCount:candidates.length,...candidates[0],...(includeCandidates?{candidates}: {})}:{status:'HOLD_NO_EXACT_FUTURE_TARGET',today,days,mode,minLeadMs,diagnostics};
}
