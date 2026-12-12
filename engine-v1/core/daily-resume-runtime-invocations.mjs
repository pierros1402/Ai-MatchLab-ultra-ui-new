// Source-bound invocation contract. No execution or reuse authority.
import { createHash } from 'node:crypto';
const rows = [
 ['standings.initial','buildStandingsDay',796,'dayKey','always','once','active-leagues'],
 ['details.initial','buildDetailsDay',975,'dayKey','always','once','detailsRebuild'],
 ['details.player-usage','buildDetailsDay',1173,'dayKey','player-usage-writes-positive','once','rebuild:true'],
 ['priors.before-value','buildModelPriors',1426,'valueFoundationSeason','foundation-stale','once','targetSeason'],
 ['value.initial','buildValueDay',1431,'dayKey','always','once','rebuild:true'],
 ['value.plan-a-checkpoint','checkpointDailyPlanA',1435,'dayKey','always','once','valueBuild'],
 ['details.final','buildDetailsDay',1672,'dayKey','always','once','rebuild:true'],
 ['snapshot.initial','exportDeploySnapshotDay',1706,'dayKey','always','once','default'],
 ['value.historical','buildValueDay',1890,'finalizeDayKey','finalization-block','once','rebuild:false'],
 ['details.historical','buildDetailsDay',1918,'finalizeDayKey','finalization-try','once','rebuild:true'],
 ['snapshot.historical','exportDeploySnapshotDay',1941,'finalizeDayKey','finalization-try','once','updateLatest:false,preserveValue:true'],
 ['snapshot.catch-up','exportDeploySnapshotDay',2169,'day','catch-up-readiness-and-value','per-day','updateLatest:false,preserveValue:true'],
 ['standings.final','buildStandingsDay',2339,'dayKey','always','once','all-leagues,finalFoundationSeason'],
 ['priors.final','buildModelPriors',2376,'finalFoundationSeason','always','once','targetSeason']
];
export const invocationContract = Object.freeze(rows.map(([id,producer,line,scope,guard,multiplicity,options])=>Object.freeze({id,producer,line,scope,guard,multiplicity,options})));
const expectedBlob='2535d842ab1f66a5b597661b62d95b2d57ea5fc5';
export function verifyInvocationSource(source,census){
 if(typeof source!=='string') throw Error('source_invalid');
 const bytes=Buffer.from(source);
 const blob=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
 if(blob!==expectedBlob) throw Error('source_blob_mismatch');
 if(!Array.isArray(census?.calls)||census.calls.length!==rows.length) throw Error('census_count_mismatch');
 const lines=source.split(/\r?\n/);
 for(const [i,row] of invocationContract.entries()){
  const c=census.calls[i];
  if(c.producer!==row.producer||c.line!==row.line||lines[row.line-1]?.trim()!==c.sourceLine.trim()) throw Error('invocation_source_mismatch');
 }
 return {invocationCount:rows.length,sourceBound:true,runtimeObserved:false,artifactOwnershipVerified:false,resumeAuthorized:false,publicationAuthorized:false};
}
// Observation identity includes the call site and concrete scope, never producer alone.
export function invocationKey(id,scope){
 const row=invocationContract.find(x=>x.id===id);
 if(!row) throw Error('unknown_invocation');
 if(typeof scope!=='string'||!(row.scope.endsWith('FoundationSeason')?/^\d{4}(?:[-/]\d{2,4})?$/:/^\d{4}-\d{2}-\d{2}$/).test(scope)) throw Error('invalid_scope');
 if(!row.scope.endsWith('FoundationSeason') && (!Number.isFinite(Date.parse(scope+'T00:00:00Z'))||new Date(scope+'T00:00:00Z').toISOString().slice(0,10)!==scope)) throw Error('invalid_day');
 return JSON.stringify([id,scope]);
}
