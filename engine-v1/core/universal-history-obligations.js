import {createHash} from 'node:crypto';
import {atomicArtifact,readOptional} from '../storage/evidence-bound-history-store.js';

// Pure queue transitions; one existing recovery coordinator owns publication.
// A census omission is never resolution. Different classifications remain separate until explicitly reconciled.
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const validDay=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00Z'))&&new Date(d+'T00:00Z').toISOString().slice(0,10)===d;
const validHash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const validCommit=s=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s);
const lanes=['historical','current','prospective'];
const schema='ai-matchlab.universal-history-obligations.v1';
export function emptyObligationLedger(){return {schema,entries:{},cursor:0,lastCensus:null};}
function lane(day,today){return day<today?'historical':day===today?'current':'prospective';}
function validateLedger(l){
  if(l?.schema!==schema||!l.entries||Array.isArray(l.entries)||!Number.isSafeInteger(l.cursor)||l.cursor<0||l.cursor>2)throw Error('INVALID_OBLIGATION_LEDGER');
  for(const [key,r] of Object.entries(l.entries)){
    if(!validHash(key)||r.key!==key||!validDay(r.day)||typeof r.identity!=='string'||!Number.isSafeInteger(r.attempts)||r.attempts<0||!Number.isSafeInteger(r.nextAttemptMs)||!['OPEN','STARTED_UNVERIFIED','RESOLVED'].includes(r.status)||key!==hash([r.kind,r.day,r.identity]))throw Error('INVALID_OBLIGATION_ENTRY');
  }
}
function clock(nowMs){if(!Number.isSafeInteger(nowMs)||nowMs<0)throw Error('INVALID_OBLIGATION_CLOCK');}
export function mergeObligationCensus(previous,rows,{today,nowMs,evidenceCommit,completeRead}={}){
  validateLedger(previous);clock(nowMs);
  if(!validDay(today)||!validCommit(evidenceCommit)||completeRead!==true||!Array.isArray(rows))throw Error('UNVERIFIED_CENSUS');
  const next=structuredClone(previous),seen=new Set();
  for(const row of rows){
    if(!row||!validDay(row.day)||typeof row.kind!=='string'||!row.kind||typeof row.identity!=='string'||!row.identity||row.authority!=='REVIEW_REQUIRED'||row.productionWrites!==0||row.key!==hash([row.kind,row.day,row.identity])||seen.has(row.key))throw Error('INVALID_CENSUS_OBLIGATION');
    seen.add(row.key);
    const old=next.entries[row.key],revision=hash(row.detail);
    const changed=old&&old.revision!==revision;
    next.entries[row.key]={...old,key:row.key,kind:row.kind,day:row.day,identity:row.identity,detail:row.detail,revision,
      firstSeenMs:old?.firstSeenMs??nowMs,lastSeenMs:nowMs,evidenceCommit,
      status:old?.status==='STARTED_UNVERIFIED'?'STARTED_UNVERIFIED':'OPEN',
      attempts:old?.attempts??0,nextAttemptMs:old?.status==='RESOLVED'||changed?nowMs:old?.nextAttemptMs??nowMs,
      resolution:null};
  }
  next.lastCensus={today,nowMs,evidenceCommit,observed:seen.size};
  return next;
}
export function selectDueObligations(ledger,{today,nowMs,budget=30}={}){
  validateLedger(ledger);clock(nowMs);
  if(!validDay(today)||!Number.isInteger(budget)||budget<1||budget>100)throw Error('INVALID_OBLIGATION_BUDGET');
  // Uncertain prior attempts must be read back, never blindly retried.
  const groups=lanes.map(p=>Object.values(ledger.entries).filter(r=>r.status!=='RESOLVED'&&r.nextAttemptMs<=nowMs&&lane(r.day,today)===p).sort((a,b)=>Number(b.status==='STARTED_UNVERIFIED')-Number(a.status==='STARTED_UNVERIFIED')||a.nextAttemptMs-b.nextAttemptMs||a.firstSeenMs-b.firstSeenMs||a.key.localeCompare(b.key)));
  const selected=[];let cursor=ledger.cursor;
  while(selected.length<budget&&groups.some(g=>g.length)){
    const row=groups[cursor].shift();cursor=(cursor+1)%3;
    if(row)selected.push({...row,action:row.status==='STARTED_UNVERIFIED'?'READBACK_REQUIRED':'REVIEW_AND_RECOVER'});
  }
  return {selected,cursor};
}
export function startObligation(ledger,key,{nowMs,attemptId,cursor}={}){
  validateLedger(ledger);clock(nowMs);
  const old=ledger.entries[key];
  if(!old||old.status!=='OPEN'||old.nextAttemptMs>nowMs||!validHash(attemptId)||!Number.isInteger(cursor)||cursor<0||cursor>2)throw Error('OBLIGATION_START_DENIED');
  const next=structuredClone(ledger);
  next.cursor=cursor;next.entries[key]={...old,status:'STARTED_UNVERIFIED',attemptId,attemptRevision:old.revision,attempts:old.attempts+1,startedAtMs:nowMs};
  return next;
}
// Only a caller-verified, exact evidence-bound readback receipt can resolve.
// This module does not independently verify external evidence or authorize writes.
export function finishObligation(ledger,key,{nowMs,receipt,verifyReceipt}={}){
  validateLedger(ledger);clock(nowMs);
  const old=ledger.entries[key];
  if(!old||old.status!=='STARTED_UNVERIFIED'||!receipt||receipt.key!==key||receipt.attemptId!==old.attemptId||receipt.revision!==old.attemptRevision||!validHash(receipt.evidenceSha256)||!validCommit(receipt.readbackCommit)||typeof verifyReceipt!=='function'||verifyReceipt(receipt,old)!==true)throw Error('OBLIGATION_READBACK_REQUIRED');
  if(!['VERIFIED_RESOLVED','VERIFIED_NO_WRITE_RETRY'].includes(receipt.verdict))throw Error('OBLIGATION_UNKNOWN_OUTCOME');
  const next=structuredClone(ledger),resolved=receipt.verdict==='VERIFIED_RESOLVED'&&old.revision===old.attemptRevision;
  next.entries[key]={...old,status:resolved?'RESOLVED':'OPEN',resolution:resolved?structuredClone(receipt):null,lastReceipt:structuredClone(receipt),nextAttemptMs:resolved?nowMs:nowMs+Math.min(86400000,900000*2**Math.min(old.attempts-1,7))};
  return next;
}
export async function readObligationLedger(file){
  const bytes=await readOptional(file);if(bytes===null)return emptyObligationLedger();
  const ledger=JSON.parse(bytes.toString('utf8'));validateLedger(ledger);return ledger;
}
// Caller must hold existing coordinator's exclusive writer authority.
// No new scheduler or automatic lock-breaking is introduced.
export async function checkpointObligationLedger(file,ledger){
  validateLedger(ledger);await atomicArtifact(file,JSON.stringify(ledger,null,2)+'\n');
}

// Route only to existing recovery capabilities; unknown classifications stay held.
// Neither a route nor an attempted call constitutes write authority.
export function obligationRecoveryRoute(row,today){
  if(!validDay(today)||!validDay(row?.day))throw Error('INVALID_RECOVERY_ROUTE_DAY');
  if(row.status==='STARTED_UNVERIFIED')return 'EXACT_READBACK';
  switch(row.kind){
    case 'DISCOVERY_BASELINE_UNAVAILABLE':
      return row.day<today?'HISTORICAL_PROVIDER_BASELINE':'EXISTING_FIXTURE_DISCOVERY';
    case 'EXPECTED_NATIVE_NOT_BOUND':return row.day<today?'REVIEWED_ARCHIVED_MATCH_IMPORT':'EXISTING_FIXTURE_DISCOVERY';
    case 'VERIFIED_EXISTING_IDENTITY_BINDING_REQUIRED':return 'EXISTING_PROVIDER_IDENTITY_RECONCILIATION';
    case 'FINAL_ARTIFACT_MISSING':return 'EXISTING_VERIFIED_FINAL_RECOVERY';
    case 'FINAL_FACT_RECONCILIATION_REQUIRED':
    case 'FINAL_SOURCE_IDENTITY_REVIEW_REQUIRED':return 'SOURCE_TRUTH_REVIEW';
    default:return 'EXPLICIT_IDENTITY_OR_SCOPE_HOLD';
  }
}
// Single-coordinator boundary. A real handler and independent readback verifier
// must be provided by the caller. A thrown handler leaves STARTED_UNVERIFIED
// durable; later execution performs only readback, not a second write.
export async function executeObligationCycle({file,today,nowMs,budget=30,handlers={},readback,verifyReceipt,attemptIdFor,exclusiveCoordinator}={}){
  if(typeof exclusiveCoordinator!=='function'||typeof readback!=='function'||typeof verifyReceipt!=='function'||typeof attemptIdFor!=='function')throw Error('BOUND_RECOVERY_COORDINATOR_REQUIRED');
  return exclusiveCoordinator(async()=>{
    let ledger=await readObligationLedger(file);
    const plan=selectDueObligations(ledger,{today,nowMs,budget}),results=[];
    for(const item of plan.selected){
      const route=obligationRecoveryRoute(item,today);
      const handler=handlers[route];
      if(route!=='EXACT_READBACK'&&typeof handler!=='function'){
        results.push({key:item.key,route,status:'HOLD_HANDLER_UNAVAILABLE'});continue;
      }
      try{
        if(route!=='EXACT_READBACK'){
          ledger=startObligation(ledger,item.key,{nowMs,attemptId:attemptIdFor(item),cursor:plan.cursor});
          await checkpointObligationLedger(file,ledger);
          await handler(structuredClone(ledger.entries[item.key]));
        }
        const current=ledger.entries[item.key];
        const receipt=await readback(structuredClone(current));
        const next=finishObligation(ledger,item.key,{nowMs,receipt,verifyReceipt});
        await checkpointObligationLedger(file,next);
        ledger=next;results.push({key:item.key,route,status:ledger.entries[item.key].status});
      }catch(error){
        // Re-read durable state rather than treating an uncertain checkpoint
        // or external side effect as a clean failure.
        ledger=await readObligationLedger(file);
        results.push({key:item.key,route,status:ledger.entries[item.key]?.status||'UNKNOWN',reason:error.message});
        break;
      }
    }
    return {results,remaining:Object.values(ledger.entries).filter(r=>r.status!=='RESOLVED').length,fullCoverageCertified:false};
  });
}
