import fs from 'node:fs';
import {resolveDataPath} from '../storage/data-root.js';
import {reviewEspnNativeOccurrence} from './espn-native-occurrence-review.js';

// Repository-reviewed evidence is opt-in. No file means no suppression.
// Original canonical records remain available for provenance and reconciliation.
const MANIFEST='fixture-occurrence-supersessions.json';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const sameTime=(a,b)=>Number.isFinite(Date.parse(a))&&Date.parse(a)===Date.parse(b);
const idPattern=/^cid_[A-Za-z0-9_]+$/;
const dayPattern=/^\d{4}-\d{2}-\d{2}$/;
function invalid(reason){throw Error('OCCURRENCE_DISPOSITION_HOLD:'+reason);}
function exactIdentity(r,s){
  return r?.canonicalId===s.canonicalId&&r.dayKey===s.dayKey&&r.leagueSlug===s.leagueSlug
    &&sameTime(r.kickoffUtc,s.kickoffUtc)&&r.providerIds?.espn===s.providerIds?.espn
    &&r.providerTeamIds?.espn?.home===s.providerTeamIds?.espn?.home
    &&r.providerTeamIds?.espn?.away===s.providerTeamIds?.espn?.away
    &&r.homeTeam===s.homeTeam&&r.awayTeam===s.awayTeam
    &&Object.keys(r.providerIds||{}).length===1&&!r.hasConflict;
}
function hasPublishedReference(row){
  for(const name of ['fixtures.json','odds.json','value-picks.json','value.json']){
    const p=resolveDataPath('deploy-snapshots',row.dayKey,name);
    if(fs.existsSync(p)&&fs.readFileSync(p,'utf8').includes(row.canonicalId))return true;
  }
  return fs.existsSync(resolveDataPath('final-results',row.dayKey,row.canonicalId+'.json'));
}
export function readVerifiedOccurrenceDispositions(){
  const p=resolveDataPath(MANIFEST);
  if(!fs.existsSync(p))return [];
  const doc=read(p);
  if(doc.schema!=='ai-matchlab.reviewed-espn-occurrence-v1'||!Array.isArray(doc.entries)||doc.entries.length>200)invalid('manifest_schema');
  const result=[],seen=new Set(),retainedIds=new Set();
  for(const entry of doc.entries){
    const {rows,observations,sourceReceipts,verifiedAt,evidenceId,retainedId,staleId}=entry;
    if(!Array.isArray(rows)||rows.length!==2||!Array.isArray(observations)||!Array.isArray(sourceReceipts)
      ||!idPattern.test(retainedId||'')||!idPattern.test(staleId||'')||!/^sha256:[a-f0-9]{64}$/.test(evidenceId||'')
      ||seen.has(staleId)||retainedIds.has(staleId)||seen.has(retainedId)||!Number.isFinite(Date.parse(verifiedAt))||Date.parse(verifiedAt)>Date.now())invalid('entry_shape');
    if(rows.some(r=>!dayPattern.test(r.dayKey)||!idPattern.test(r.canonicalId)||!/^[a-z0-9_.-]+$/.test(r.leagueSlug)))invalid('row_path');
    const days=new Set(sourceReceipts.map(r=>r.day));
    if(days.size!==sourceReceipts.length||sourceReceipts.length<2||sourceReceipts.some(r=>!dayPattern.test(r.day)||r.ok!==true||r.httpStatus!==200||!(/^[a-f0-9]{64}$/.test(r.sha256||''))||r.url!=='https://site.api.espn.com/apis/site/v2/sports/soccer/'+rows[0].leagueSlug+'/scoreboard?dates='+r.day.replaceAll('-','')+'&limit=1000')||rows.some(r=>!days.has(r.dayKey)))invalid('source_window');
    const decision=reviewEspnNativeOccurrence(rows,observations,{nowMs:Date.parse(verifiedAt),completeSourceWindow:true});
    if(decision.status!=='EXACT_SUPERSESSION_PROPOSED'||decision.retained!==retainedId||decision.superseded.length!==1||decision.superseded[0]!==staleId)invalid('source_decision');
    const current=rows.map(s=>{
      const raw=read(resolveDataPath('canonical-fixtures',s.dayKey,s.leagueSlug+'.json')).fixtures;
      const matches=raw.filter(r=>r.canonicalId===s.canonicalId);
      if(matches.length!==1||!exactIdentity(matches[0],s))invalid('raw_identity_drift:'+s.canonicalId);
      return matches[0];
    });
    const stale=current.find(r=>r.canonicalId===staleId),retained=current.find(r=>r.canonicalId===retainedId);
    if(stale.status!=='PRE'||hasPublishedReference(stale))invalid('published_or_nonprematch_stale:'+staleId);
    if(!retained)invalid('retained_missing');
    seen.add(staleId);retainedIds.add(retainedId);
    result.push({canonicalId:staleId,retainedId,dayKey:stale.dayKey,leagueSlug:stale.leagueSlug,kickoffUtc:stale.kickoffUtc,home:stale.homeTeam,away:stale.awayTeam,evidenceId,verifiedAt});
  }
  return result;
}
