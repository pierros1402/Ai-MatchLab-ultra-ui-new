// Read-only bounded qualification of real archived/current rows and independently
// retrieved ESPN responses. Never changes the existing full-replay admission gate.
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { shiftDay } from '../core/daykey.js';
import { qualifyEspnReplayObservation, sha256 } from '../core/canonical-terminal-replay-espn.mjs';
import { ESPN_BASE } from '../config.js';

const root=process.env.RUNNER_TEMP;
if(!root || !/^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA||'')) throw Error('CI binding required');
const reportBytes=fs.readFileSync(path.join(root,'canonical-reconciliation.json'));
const audit=JSON.parse(reportBytes);
const observations=JSON.parse(fs.readFileSync(path.join(root,'independent-espn-observations.json')));
if(observations.reconciliationSha256!==sha256(reportBytes) ||
   observations.producerCommit!==process.env.GITHUB_SHA || observations.publicationAuthorized!==false)
  throw Error('observation_report_binding_mismatch');
if(!/^\d{4}-\d{2}-\d{2}$/.test(audit.dayKey))throw Error('invalid_audit_day');
const indexed=new Map();
for(const o of observations.observations){
  const key=o.binding?.canonicalId;
  if(!key||indexed.has(key))throw Error('duplicate_observation_identity');
  indexed.set(key,o);
}
const boardCache=new Map();
const boardEvidence=[];
async function getBoard(slug,sourceDate) {
  const key=slug+'|'+sourceDate;
  if(boardCache.has(key)) return boardCache.get(key);
  const promise=(async()=>{
    if(!/^[a-z0-9._-]+$/.test(slug))throw Error('invalid_provider_slug');
    const url=ESPN_BASE+'/'+slug+'/scoreboard?dates='+sourceDate.replaceAll('-','');
    try{
      const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(10000),
        headers:{'user-agent':'Ai-MatchLab independent replay qualification','accept':'application/json'}});
      if(!response.ok||response.url!==url)throw Error('scoreboard_response_rejected:'+response.status);
      const chunks=[];let size=0;
      for await(const chunk of response.body){
        size+=chunk.length;
        if(size>8000000)throw Error('scoreboard_response_too_large');
        chunks.push(Buffer.from(chunk));
      }
      const rawBytes=Buffer.concat(chunks),responseSha256=sha256(rawBytes),observedAt=new Date().toISOString();
      boardEvidence.push({slug,sourceDate,url,responseSha256,observedAt,responseBase64:rawBytes.toString('base64')});
      return {rawBytes,responseSha256,observedAt};
    }catch(error){boardEvidence.push({slug,sourceDate,url,reason:error.message});return null;}
  })();
  boardCache.set(key,promise);
  return promise;
}
const tasks=[];
function index(rows) {
  const m=new Map();
  for(const row of rows){
    if(typeof row.canonicalId!=='string'||!row.canonicalId||m.has(row.canonicalId))
      throw Error('invalid_fixture_identity');
    m.set(row.canonicalId,row);
  }
  return m;
}
for(const item of audit.files.filter(x=>!x.qualified)){
  const prefix='data/canonical-fixtures/'+audit.dayKey+'/';
  if(!item.path.startsWith(prefix)||!/^[-a-z0-9._]+\.json$/.test(item.path.slice(prefix.length)))
    throw Error('unsafe_audit_path');
  const savedBytes=fs.readFileSync(path.join(root,path.basename(item.path)));
  const currentBytes=fs.readFileSync(item.path);
  if(sha256(savedBytes)!==item.savedSha256||sha256(currentBytes)!==item.currentSha256)
    throw Error('canonical_byte_binding_mismatch:'+item.path);
  const saved=JSON.parse(savedBytes),current=JSON.parse(currentBytes);
  if(saved.dayKey!==audit.dayKey||current.dayKey!==audit.dayKey||saved.leagueSlug!==current.leagueSlug)
    throw Error('canonical_envelope_binding_mismatch');
  const old=index(saved.fixtures),next=index(current.fixtures);
  for(const cid of new Set([...old.keys(),...next.keys()])){
    const before=old.get(cid),after=next.get(cid)??null;
    if(!before||before.source!=='espn'||equal(before,after))continue;
    tasks.push({item,before,after,leagueSlug:saved.leagueSlug,currentMeta:current.sourceMeta});
  }
}
const results=[];
let cursor=0;
async function worker(){
  while(cursor<tasks.length){
    const t=tasks[cursor++];
    const {item,before,after,leagueSlug,currentMeta}=t;
    const common={before,after,dayKey:audit.dayKey,leagueSlug,currentMeta};
    const o=indexed.get(before.canonicalId);
    const attempts=[];
    let qualified=null,kickoffSummaryProof=null;
    if(o?.responseBase64&&o.responseSha256){
      const rawBytes=Buffer.from(o.responseBase64,'base64');
      const slug=before.providerLeagueSlug||before.leagueSlug;
      const expected=ESPN_BASE+'/'+slug+'/summary?event='+before.providerIds?.espn;
      const result=o.endpoint===expected&&equal(o.binding,item.sourceBindings.find(b=>b.canonicalId===before.canonicalId))&&
        rawBytes.toString('base64')===o.responseBase64
        ? qualifyEspnReplayObservation({...common,sourceKind:'summary',rawBytes,
            responseSha256:o.responseSha256,observedAt:o.observedAt})
        : {decision:'HOLD',boundedTruthQualified:false,reason:'summary_binding_mismatch'};
      if(o.endpoint===expected&&equal(o.binding,item.sourceBindings.find(b=>b.canonicalId===before.canonicalId))&&rawBytes.toString('base64')===o.responseBase64&&sha256(rawBytes)===o.responseSha256)
        kickoffSummaryProof={rawBytes,responseSha256:o.responseSha256,observedAt:o.observedAt};
      attempts.push(result);
      if(result.boundedTruthQualified)qualified=result;
    }
    // A retrospective scoreboard cannot independently recreate an historical LIVE observation.
    if(!qualified&&after?.status==='FT'){
      const slug=before.providerLeagueSlug||before.leagueSlug;
      for(const sourceDate of [audit.dayKey,shiftDay(audit.dayKey,-1),shiftDay(audit.dayKey,1)]){
        const board=await getBoard(slug,sourceDate);
        if(!board){attempts.push({decision:'HOLD',sourceDate,reason:'scoreboard_unavailable'});continue;}
        const result=qualifyEspnReplayObservation({...common,...board,sourceKind:'scoreboard',sourceDate,kickoffSummaryProof});
        attempts.push({...result,sourceDate});
        if(result.boundedTruthQualified){qualified=result;break;}
      }
    }
    results.push({path:item.path,canonicalId:before.canonicalId,
      savedSha256:item.savedSha256,currentSha256:item.currentSha256,
      decision:qualified?.decision??'HOLD',boundedTruthQualified:!!qualified,
      historicalObservationVerified:false,publicationAuthorized:false,attempts});
  }
}
await Promise.all(Array.from({length:Math.min(4,tasks.length)},worker));
results.sort((a,b)=>a.path.localeCompare(b.path)||a.canonicalId.localeCompare(b.canonicalId));
boardEvidence.sort((a,b)=>a.slug.localeCompare(b.slug)||a.sourceDate.localeCompare(b.sourceDate));
const result={schema:'ai-matchlab.espn-replay-bounded-truth-qualification.v1',
  producerCommit:process.env.GITHUB_SHA,dayKey:audit.dayKey,
  reconciliationSha256:sha256(reportBytes),rows:results,boardEvidence,
  fullCurrentTruthQualified:false,canonicalWriteAuthorized:false,publicationAuthorized:false};
fs.writeFileSync(path.join(root,'espn-bounded-truth-qualification.json'),JSON.stringify(result));
console.log(JSON.stringify({candidates:results.length,qualified:results.filter(x=>x.boundedTruthQualified).length,
  terminal:results.filter(x=>x.decision==='EXACT_TERMINAL_BUNDLE').length,
  wrongDay:results.filter(x=>x.decision==='EXACT_WRONG_DAY_REMOVAL').length,
  held:results.filter(x=>!x.boundedTruthQualified).length,fullCurrentTruthQualified:false}));
