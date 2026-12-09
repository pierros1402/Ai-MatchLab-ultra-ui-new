// Shared strict deadline contract for independently verified timestamps.
// This helper does not establish signature validity or authorize publication.
const instant=(v,canonical=false)=>{
 if(typeof v!=='string'||!Number.isFinite(Date.parse(v))||(canonical&&new Date(v).toISOString()!==v))throw Error('abc_timestamp_invalid_instant');
 return Date.parse(v);
};
export function assertThreePlanTimestampWindow({observedAt,generatedAt,committedAt,kickoffs,accuracyMs=0}){
 if(!Number.isSafeInteger(accuracyMs)||accuracyMs<0||accuracyMs>60000||!Array.isArray(kickoffs))throw Error('abc_timestamp_invalid_window');
 const observed=instant(observedAt,true),earliest=observed-accuracyMs,latest=observed+accuracyMs;
 if(earliest<instant(generatedAt)||earliest<instant(committedAt)||kickoffs.some(k=>latest>=instant(k)))throw Error('abc_timestamp_outside_window');
 return {observedAt,earliestPossibleAt:new Date(earliest).toISOString(),latestPossibleAt:new Date(latest).toISOString(),publicationAuthorized:false};
}
