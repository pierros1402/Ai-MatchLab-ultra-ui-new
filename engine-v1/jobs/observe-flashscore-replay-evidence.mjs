// Read-only collection using the existing production Flashscore feed parser.
// Exact response bytes and ordered native IDs are evidence, not publication authority.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { athensDayKey, athensDayFromKickoff, shiftDay } from '../core/daykey.js';
import { qualifyFlashscoreReplay } from '../core/canonical-terminal-replay-flashscore.mjs';
import { parseFlashscoreFeed } from '../odds/flashscore-fixtures-source.js';
const hash=b=>createHash('sha256').update(b).digest('hex');
const root=process.env.RUNNER_TEMP;
if(!root||!/^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA||''))throw Error('CI binding required');
const raw=fs.readFileSync(path.join(root,'canonical-reconciliation.json'));
const audit=JSON.parse(raw);
if(!/^\d{4}-\d{2}-\d{2}$/.test(audit.dayKey))throw Error('invalid_audit_day');
const observedToday=athensDayKey();
const offset=Math.round((Date.parse(audit.dayKey+'T00:00:00Z')-Date.parse(observedToday+'T00:00:00Z'))/86400000);
const feeds=[];
const candidates=[];
for(const item of audit.files.filter(x=>!x.qualified)){
  const prefix='data/canonical-fixtures/'+audit.dayKey+'/';
  if(!item.path.startsWith(prefix)||!/^[-a-z0-9._]+\.json$/.test(item.path.slice(prefix.length)))throw Error('unsafe_audit_path');
  const saved=fs.readFileSync(path.join(root,path.basename(item.path))),current=fs.readFileSync(item.path);
  if(hash(saved)!==item.savedSha256||hash(current)!==item.currentSha256)throw Error('canonical_byte_binding_mismatch');
  const old=JSON.parse(saved),next=JSON.parse(current);
  for(const b of item.sourceBindings.filter(b=>b.provider==='flashscore')){
    const prior=old.fixtures.filter(r=>r.canonicalId===b.canonicalId);
    const later=next.fixtures.filter(r=>r.canonicalId===b.canonicalId);
    candidates.push({path:item.path,binding:b,before:prior.length===1?prior[0]:null,
      after:later.length===1?later[0]:null,savedSha256:item.savedSha256,currentSha256:item.currentSha256});
  }
}
if(Math.abs(offset)<=6)for(const off of [offset,offset-1,offset+1]){
  const url='https://2.flashscore.ninja/2/x/feed/f_1_'+off+'_3_en_1';
  try{
    const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{'x-fsign':'SW9D1eZo','user-agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36','referer':'https://www.flashscore.com/'}});
    if(!response.ok||response.url!==url)throw Error('feed_response_rejected:'+response.status);
    const chunks=[];let size=0;
    for await(const chunk of response.body){size+=chunk.length;if(size>16000000)throw Error('feed_too_large');chunks.push(Buffer.from(chunk));}
    const bytes=Buffer.concat(chunks),observedAt=new Date().toISOString();
    if(athensDayKey(new Date(observedAt))!==observedToday)throw Error('observation_day_changed');
    const rows=parseFlashscoreFeed(bytes.toString('utf8'));
    feeds.push({offset:off,requestedDay:shiftDay(observedToday,off),url,observedAt,
      responseSha256:hash(bytes),responseBase64:bytes.toString('base64'),rows});
  }catch(error){feeds.push({offset:off,url,reason:error.message,rows:[]});}
}
const results=candidates.map(({path,binding,before,after,savedSha256,currentSha256})=>{
  const attempts=[];
  const qualifications=[];
  for(const feed of feeds){
    if(feed.responseBase64)qualifications.push(qualifyFlashscoreReplay({before,after,dayKey:audit.dayKey,rawBytes:Buffer.from(feed.responseBase64,'base64'),responseSha256:feed.responseSha256,observedAt:feed.observedAt}));
    const matches=feed.rows.filter(r=>r.matchId===binding.nativeId);
    for(const row of matches){
      const identity=!!(binding.exactArchivedBinding&&before&&after&&matches.length===1&&
        before.providerIds?.flashscore===binding.nativeId&&before.sourceId===binding.nativeId&&
        before.sourceMatchId===binding.nativeId&&row.homeProviderTeamId===binding.orderedTeamIds?.home&&
        row.awayProviderTeamId===binding.orderedTeamIds?.away&&row.homeProviderTeamId&&row.awayProviderTeamId&&
        row.homeProviderTeamId!==row.awayProviderTeamId&&row.kickoffUtc&&
        athensDayFromKickoff(row.kickoffUtc)===audit.dayKey&&Date.parse(row.kickoffUtc)===Date.parse(before.kickoffUtc));
      attempts.push({offset:feed.offset,responseSha256:feed.responseSha256,row,exactNativeAndSidesAndKickoff:identity,
        terminalScoreCorroborated:!!(identity&&row.playedFinal&&after.status==='FT'&&
          Number.isSafeInteger(row.scoreHome)&&Number.isSafeInteger(row.scoreAway)&&
          row.scoreHome===after.scoreHome&&row.scoreAway===after.scoreAway)});
    }
  }
  const passed=qualifications.filter(q=>q.boundedTruthQualified);
  const conflicts=attempts.some(a=>a.exactNativeAndSidesAndKickoff===false)||attempts.some(a=>a.exactNativeAndSidesAndKickoff&&after?.status==='FT'&&!a.terminalScoreCorroborated)||attempts.some(a=>a.exactNativeAndSidesAndKickoff&&after?.status==='STATUS_POSTPONED'&&a.row.statusDetailCode!=='4');
  const qualified=passed.length>0&&!conflicts;
  return {path,canonicalId:binding.canonicalId,savedSha256,currentSha256,attempts,qualifications,
    sourceAuthorityVerified:false,boundedTruthQualified:qualified,publicationAuthorized:false,
    decision:qualified?passed[0].decision:'HOLD',reason:qualified?null:conflicts?'conflicting_feed_observation':attempts.length?'full_field_and_status_evidence_required':'exact_native_event_not_observed'};
});
const result={schema:'ai-matchlab.independent-flashscore-replay-observations.v1',
  producerCommit:process.env.GITHUB_SHA,dayKey:audit.dayKey,reconciliationSha256:hash(raw),
  observedToday,offset,feeds:feeds.map(({rows,...f})=>({...f,parsedRows:rows.length})),rows:results,
  fullCurrentTruthQualified:false,canonicalWriteAuthorized:false,publicationAuthorized:false};
fs.writeFileSync(path.join(root,'independent-flashscore-observations.json'),JSON.stringify(result));
console.log(JSON.stringify({candidates:results.length,successfulFeeds:feeds.filter(f=>f.responseSha256).length,
  exactBindings:results.filter(r=>r.attempts.some(a=>a.exactNativeAndSidesAndKickoff)).length,
  terminalScores:results.filter(r=>r.attempts.some(a=>a.terminalScoreCorroborated)).length}));
