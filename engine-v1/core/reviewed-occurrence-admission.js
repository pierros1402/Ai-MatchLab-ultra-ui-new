import {createHash} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';
import {reviewEspnNativeOccurrence} from './espn-native-occurrence-review.js';

// Admission is a read-only decision, not a production writer or permission.
// The caller must pin the current tree and inventory independently.
const hash=b=>createHash('sha256').update(b).digest('hex');
const sha=/^[a-f0-9]{40}$/;
const day=/^\d{4}-\d{2}-\d{2}$/;
const cid=/^cid_[A-Za-z0-9_]+$/;
const parse=b=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));
const url=(league,d)=>'https://site.api.espn.com/apis/site/v2/sports/soccer/'+league+'/scoreboard?dates='+d.replaceAll('-','')+'&limit=1000';
const hold=reason=>({status:'HOLD',reason,productionWrite:false,publicationAuthorized:false,activationAuthorized:false});
function requireThat(ok,reason){if(!ok)throw Error(reason);}
export function parseOccurrenceSource(raw,league){
  requireThat(Buffer.isBuffer(raw)&&raw.length<=20*1024*1024,'SOURCE_BYTES');
  const j=parse(raw);
  requireThat(j.leagues?.some(l=>l.slug===league||l.abbreviation===league)&&Array.isArray(j.events)&&j.events.length<1000,'SOURCE_COMPETITION_OR_COMPLETENESS');
  const ids=new Set();
  return j.events.map(e=>{
    const providerId=String(e.id||'');
    requireThat(/^\d+$/.test(providerId)&&!ids.has(providerId)&&e.competitions?.length===1,'SOURCE_EVENT_IDENTITY');
    ids.add(providerId);
    const c=e.competitions[0],h=c.competitors?.filter(x=>x.homeAway==='home'),a=c.competitors?.filter(x=>x.homeAway==='away');
    requireThat(h?.length===1&&a?.length===1&&c.competitors.length===2,'SOURCE_SIDES');
    const homeId=String(h[0].team?.id||h[0].id||''),awayId=String(a[0].team?.id||a[0].id||'');
    const t=e.status?.type||c.status?.type;
    requireThat(/^\d+$/.test(homeId)&&/^\d+$/.test(awayId)&&homeId!==awayId&&
      t&&['pre','in','post'].includes(t.state)&&typeof t.completed==='boolean'&&Number.isFinite(Date.parse(e.date))&&
      (!c.date||Date.parse(c.date)===Date.parse(e.date)),'SOURCE_NATIVE_STATUS');
    return {providerId,leagueSlug:league,homeId,awayId,kickoffUtc:e.date,state:t.state,completed:t.completed};
  });
}
export function isAllowedOccurrenceReference(p,row){
  return p==='data/canonical-fixtures/'+row.dayKey+'/'+row.leagueSlug+'.json'||
    p==='data/value-data-acquisition/queue.json'||
    /^data\/history-coverage\/\d{4}-\d{2}-\d{2}\/(?:before|after)\.json$/.test(p)||
    /^data\/value-data-acquisition\/\d{4}-\d{2}-\d{2}\.json$/.test(p)||
    p.match(/^data\/value-data-acquisition\/\d{4}-\d{2}-\d{2}\/([a-z0-9_.-]+)\.results\.research\.json$/)?.[1]===row.leagueSlug;
}
export function qualifyOccurrenceAdmission({evidenceBytes,manifestBytes,rawSources,priorEntries,currentRows,referencePaths,pin,nowMs}={}){
  try{
    requireThat(Number.isFinite(nowMs)&&pin&&[pin.candidateSha,pin.inputSha,pin.inputDataTree].every(v=>typeof v==='string'&&sha.test(v)),'PIN_OR_CLOCK');
    requireThat(Buffer.isBuffer(evidenceBytes)&&evidenceBytes.length<=1024*1024&&Buffer.isBuffer(manifestBytes)&&manifestBytes.length<=1024*1024,'EVIDENCE_SIZE');
    const e=parse(evidenceBytes),m=parse(manifestBytes),evidenceId='sha256:'+hash(evidenceBytes);
    requireThat(e.schema==='ai-matchlab.occurrence-renewal-evidence-v1'&&m.schema==='ai-matchlab.reviewed-espn-occurrence-v1','SCHEMA');
    requireThat(['candidateSha','inputSha','inputDataTree'].every(k=>e[k]===pin[k]),'INPUT_PIN_DRIFT');
    requireThat(e.productionWrite===false&&e.publicationAuthorized===false&&e.activationManifestCommitted===false,'UNEXPECTED_AUTHORITY');
    requireThat(Array.isArray(priorEntries)&&priorEntries.length>0&&priorEntries.length<=200&&Array.isArray(e.entries)&&e.entries.length===priorEntries.length&&
      same(m.entries,e.entries.map(r=>({...r,evidenceId}))), 'MANIFEST_OR_SCOPE_DRIFT');
    requireThat(Array.isArray(currentRows)&&Array.isArray(e.sourceRequests)&&rawSources instanceof Map&&referencePaths&&typeof referencePaths==='object','CURRENT_INPUT_MISSING');
    const leagues=new Set(priorEntries.flatMap(x=>x.rows.map(r=>r.leagueSlug)));
    requireThat(leagues.size===1,'MULTI_LEAGUE_WINDOW_UNSUPPORTED');
    const league=[...leagues][0];
    requireThat(/^[a-z0-9_.-]+$/.test(league),'LEAGUE');
    const days=[...new Set(priorEntries.flatMap(x=>x.sourceReceipts.map(r=>r.day)))].sort();
    requireThat(days.length>=2&&days.length<=14&&days.every(d=>day.test(d))&&e.sourceRequests.length===days.length&&rawSources.size===days.length,'SOURCE_WINDOW');
    const verified=Date.parse(e.verifiedAt);
    requireThat(Number.isFinite(verified)&&verified<=nowMs,'VERIFICATION_CLOCK');
    const observed=[],deadlines=[];
    for(const d of days){
      const rr=e.sourceRequests.filter(r=>r.day===d);
      requireThat(rr.length===1,'SOURCE_WINDOW');
      const r=rr[0],t=Date.parse(r.observedAt),raw=rawSources.get(d);
      requireThat(r.url===url(league,d)&&r.ok===true&&r.httpStatus===200&&Number.isFinite(t)&&t<=verified&&t<=nowMs,'SOURCE_RECEIPT');
      requireThat(Buffer.isBuffer(raw)&&hash(raw)===r.sha256,'RAW_DIGEST');
      const obs=parseOccurrenceSource(raw,league);
      requireThat(obs.length===r.events,'SOURCE_COUNT');
      observed.push(...obs);deadlines.push(t+300000);
    }
    const seen=new Set(),retained=new Set();
    for(const entry of e.entries){
      requireThat(Array.isArray(entry.rows)&&entry.rows.length===2&&cid.test(entry.staleId)&&cid.test(entry.retainedId)&&entry.staleId!==entry.retainedId&&
        !seen.has(entry.staleId)&&!retained.has(entry.staleId)&&!seen.has(entry.retainedId)&&!retained.has(entry.retainedId),'DUPLICATE_OR_INVALID_SCOPE');
      const old=priorEntries.filter(o=>o.staleId===entry.staleId&&o.retainedId===entry.retainedId);
      requireThat(old.length===1,'UNREVIEWED_SCOPE');
      const id=old[0].rows[0].providerIds.espn;
      const rows=currentRows.filter(r=>r.leagueSlug===league&&r.providerIds?.espn===id);
      requireThat(rows.length===2&&same(rows,entry.rows)&&entry.rows.every(r=>day.test(r.dayKey)&&days.includes(r.dayKey)),'CURRENT_CANONICAL_DRIFT');
      // Bind native identity and occurrence to the independently reviewed set,
      // not merely a newly rehashed proposal.
      for(const row of rows){
        const o=old[0].rows.find(r=>r.canonicalId===row.canonicalId);
        requireThat(o&&row.dayKey===o.dayKey&&row.leagueSlug===o.leagueSlug&&Date.parse(row.kickoffUtc)===Date.parse(o.kickoffUtc)&&
          row.homeTeam===o.homeTeam&&row.awayTeam===o.awayTeam&&same(row.providerIds,o.providerIds)&&same(row.providerTeamIds,o.providerTeamIds),'PRIOR_IDENTITY_DRIFT');
        deadlines.push(Date.parse(row.kickoffUtc));
      }
      requireThat(entry.verifiedAt===e.verifiedAt&&same(entry.sourceReceipts,e.sourceRequests)&&same(entry.observations,observed.filter(o=>o.providerId===id)),'OBSERVATION_PROJECTION_DRIFT');
      const decision=reviewEspnNativeOccurrence(rows,entry.observations,{nowMs,completeSourceWindow:true});
      requireThat(decision.status==='EXACT_SUPERSESSION_PROPOSED'&&decision.retained===entry.retainedId&&same(decision.superseded,[entry.staleId]),'CURRENT_DECISION_HOLD');
      const stale=rows.find(r=>r.canonicalId===entry.staleId),refs=referencePaths[entry.staleId];
      requireThat(stale&&Array.isArray(refs)&&new Set(refs).size===refs.length&&refs.includes('data/canonical-fixtures/'+stale.dayKey+'/'+league+'.json')&&
        refs.every(p=>typeof p==='string'&&isAllowedOccurrenceReference(p,stale)),'REFERENCE_HOLD');
      seen.add(entry.staleId);retained.add(entry.retainedId);
    }
    requireThat(Object.keys(referencePaths).length===seen.size,'REFERENCE_SCOPE_DRIFT');
    const expiresAtMs=Math.min(...deadlines);
    requireThat(Number.isFinite(expiresAtMs)&&nowMs<expiresAtMs,'ADMISSION_EXPIRED');
    return {status:'PRIVATE_ADMISSION_CANDIDATE_VERIFIED',evidenceId,expiresAtMs,staleIds:[...seen],productionWrite:false,publicationAuthorized:false,activationAuthorized:false};
  }catch(err){return hold(String(err?.message||err));}
}
