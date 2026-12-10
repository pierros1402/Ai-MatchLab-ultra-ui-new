import fs from 'node:fs';
import path from 'node:path';
import {athensDayKey} from '../core/daykey.js';
import {effectiveLeagueSeedsForDay} from '../core/daily-league-admission.js';
import {selectTeamHistoryTargets} from '../source-discovery/team-history-researcher.js';

// Qualification only: never invent a future fixture or move the clock backwards.
// A missing day inventory or unavailable exact anchor remains an explicit HOLD.
export function selectHistoryQualificationTarget({root=process.cwd(),nowMs=Date.now(),mode='team',minLeadMs=20*60000}={}){
  if(!['team','provider'].includes(mode)||!Number.isFinite(nowMs)||!Number.isFinite(minLeadMs)||minLeadMs<0)throw Error('INVALID_QUALIFICATION_SCOPE');
  const today=athensDayKey(new Date(nowMs));
  const read=p=>{const file=path.join(root,p);return fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):null;};
  const dir=path.join(root,'data/canonical-fixtures');
  if(!fs.existsSync(dir))return {status:'HOLD_NO_CANONICAL_INVENTORY',today};
  const maxDay=athensDayKey(new Date(nowMs+7*86400000));
  const days=fs.readdirSync(dir).filter(d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&d>=today&&d<=maxDay&&(mode!=='provider'||d===today)).sort();
  const candidates=[];
  for(const day of days){
    const enabled=new Set(effectiveLeagueSeedsForDay(day,{write:false}).effectiveSeeds);
    const discovery=read('data/competition-discovery/'+day+'.json');
    const readiness=read('data/value-data-readiness/'+day+'.json');
    const gaps=new Set((readiness?.rows||[]).filter(r=>r.reasons?.includes('minimum_recent_sample')).map(r=>r.canonicalId));
    for(const name of fs.readdirSync(path.join(dir,day)).filter(n=>n.endsWith('.json')).sort()){
      const slug=name.slice(0,-5);
      if(!enabled.has(slug))continue;
      const file='data/canonical-fixtures/'+day+'/'+name;
      const doc=read(file);
      if(!Array.isArray(doc?.fixtures))continue;
      const evidence=mode==='team'?read('data/value-data-acquisition/'+day+'/'+slug+'.results.research.json'):null;
      for(const fixture of doc.fixtures){
        const native=fixture.providerIds?.flashscore;
        const kickoff=Date.parse(fixture.kickoffUtc);
        if(!/^[A-Za-z0-9]{6,16}$/.test(native||'')||!Number.isFinite(kickoff)||kickoff-nowMs<minLeadMs||fixture.dayKey!==day||fixture.leagueSlug!==slug||fixture.hasConflict===true)continue;
        if(doc.fixtures.filter(r=>r.providerIds?.flashscore===native).length!==1)continue;
        let selection=null;
        if(mode==='provider'){
          if(discovery?.ok!==true||discovery.dayKey!==day||discovery.provider!=='flashscore'||!discovery.competitions?.some(r=>r.canonicalSlug===slug&&r.classification==='known_active'&&r.acquisitionEligible===true&&r.publicationEligible===true&&r.targetDaySourceIds?.includes(native)))continue;
          if(!fixture.providerTeamIds?.flashscore?.home||!fixture.providerTeamIds?.flashscore?.away)continue;
        }else{
          if(!evidence)continue;
          selection=selectTeamHistoryTargets(evidence,[{...fixture,modelInputDiagnosis:{homeSample:0,awaySample:0}}],doc.fixtures,{},nowMs,2);
          if(selection.targets.length!==2)continue;
        }
        candidates.push({day,slug,native,file,fixture,fixtures:doc.fixtures,evidence,selection,deficit:gaps.has(fixture.canonicalId)});
      }
    }
  }
  candidates.sort((a,b)=>Number(b.deficit)-Number(a.deficit)||Date.parse(a.fixture.kickoffUtc)-Date.parse(b.fixture.kickoffUtc)||a.native.localeCompare(b.native));
  return candidates.length?{status:'SELECTED',today,candidateCount:candidates.length,...candidates[0]}:{status:'HOLD_NO_EXACT_FUTURE_TARGET',today,days,mode,minLeadMs};
}
