import {researchTeamHistory} from '../source-discovery/team-history-researcher.js';
import {prepareVerifiedHistoryRecovery} from './prepare-verified-history-recovery.js';

 // Qualification only. Existing selector provides exact anchors; no change
 // to production per-call limits, source authority or publication.
export async function qualifyHistoryRecoveryBatch(queue,{canonicalRows,finalRows,nowFn=()=>Date.now(),research=researchTeamHistory,prepare=prepareVerifiedHistoryRecovery,limit=24,pathExists=()=>false,onCheckpoint=async()=>{}}={}){
  if(!Array.isArray(queue)||!Array.isArray(canonicalRows)||!Array.isArray(finalRows)||!Number.isInteger(limit)||limit<1||limit>40)throw Error('INVALID_BATCH_SCOPE');
  const targets=new Map(),fixtureClaims=new Map(),held=[];
  for(const entry of queue){
    if(!entry.fixture?.canonicalId||!Array.isArray(entry.selection?.targets))throw Error('INVALID_QUEUE_ENTRY');
    const old=fixtureClaims.get(entry.fixture.canonicalId);
    if(old&&JSON.stringify(old)!==JSON.stringify(entry.fixture))throw Error('CONFLICTING_FIXTURE_CLAIM');
    fixtureClaims.set(entry.fixture.canonicalId,entry.fixture);
    for(const target of entry.selection.targets){
      if(target.canonicalId!==entry.fixture.canonicalId||target.leagueSlug!==entry.fixture.leagueSlug||!target.providerTeamId||target.key!==target.leagueSlug+'|'+target.providerTeamId)throw Error('INVALID_TARGET_BINDING');
      const prev=targets.get(target.key);
      if(prev&&(prev.target.providerTeamSlug!==target.providerTeamSlug||prev.target.team!==target.team)){
        held.push({key:target.key,reason:'CONFLICTING_TEAM_ROUTE',canonicalIds:[prev.target.canonicalId,target.canonicalId]});
      }else if(!prev||Number(entry.deficit)>Number(prev.deficit)||(entry.deficit===prev.deficit&&Date.parse(target.kickoffUtc)<Date.parse(prev.target.kickoffUtc)))targets.set(target.key,{target,deficit:Boolean(entry.deficit)});
    }
  }
  const blocked=new Set(held.map(r=>r.key));
  const ordered=[...targets.values()].filter(r=>!blocked.has(r.target.key)).sort((a,b)=>Number(b.deficit)-Number(a.deficit)||Date.parse(a.target.kickoffUtc)-Date.parse(b.target.kickoffUtc)||a.target.key.localeCompare(b.target.key));
  const selected=ordered.slice(0,limit),deferred=ordered.slice(limit).map(x=>x.target);
  const receipts=[],bindings=[];
  for(let offset=0;offset<selected.length;offset+=2){
    const group=selected.slice(offset,offset+2);
    for(const {target} of group){
      if(Date.parse(target.kickoffUtc)<=nowFn()){
        receipts.push({key:target.key,status:'HOLD_TARGET_KICKOFF_PASSED'});continue;
      }
      try{
        const result=await research(target,{nowMs:nowFn()});
        bindings.push({target,documents:result.documents||[]});
        receipts.push({key:target.key,status:result.status,responseSha256:result.responseSha256||null,documents:result.documents?.length||0});
      }catch(error){receipts.push({key:target.key,status:'HOLD_SOURCE_EXCEPTION',reason:error.message});}
    }
    await onCheckpoint({receipts:[...receipts],deferred:[...deferred,...selected.slice(offset+2).map(x=>x.target)],held:[...held],productionWrites:0});
  }
  const prepared=bindings.length?await prepare(bindings,{fixtures:[...fixtureClaims.values()],canonicalRows,finalRows,nowFn,pathExists,maxCandidates:40}):null;
  return {schema:'ai-matchlab.history-batch-qualification.v1',status:'BATCH_SOURCE_REVIEW_NOT_PRODUCTION',queueFixtures:queue.length,uniqueTeamTargets:targets.size,selected:selected.length,receipts,held,deferred,prepared,productionWrites:0,applicationAuthorized:false,fullCoverageCertified:false};
}
