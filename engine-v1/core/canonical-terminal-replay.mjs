// Qualify current terminal truth without rewriting archived predictions or canonical.
import {isDeepStrictEqual as equal} from 'node:util';
import {digest} from './daily-resume-contract.mjs';
const mutable = new Set(['status','statusType','rawStatus','minute','scoreHome','scoreAway','lastSeenAt']);
const omit = (row, keys) => Object.fromEntries(Object.entries(row).filter(([key])=>!keys.has(key)));
const frozen = row => omit(Object.fromEntries(Object.entries(row).filter(([key,value])=>
  !(['penalties','decidedBy'].includes(key)&&value==null))),mutable);
function check(ok, reason) { if (!ok) throw Error(reason); }
export function qualifyCanonicalTerminalReplay(savedBytes, currentBytes) {
  const saved=JSON.parse(savedBytes), current=JSON.parse(currentBytes);
  check(Array.isArray(saved.fixtures)&&Array.isArray(current.fixtures),'canonical_replay_shape');
  check(equal(omit(saved,new Set(['fixtures','updatedAt','sourceMeta'])),
    omit(current,new Set(['fixtures','updatedAt','sourceMeta']))),'canonical_replay_envelope_drift');
  check(equal(omit(saved.sourceMeta||{},new Set(['flashscoreFinalRefresh'])),
    omit(current.sourceMeta||{},new Set(['flashscoreFinalRefresh']))),'canonical_replay_provenance_drift');
  const ids=rows=>rows.map(row=>row.canonicalId);
  check(saved.fixtures.length===current.fixtures.length &&
    new Set(ids(saved.fixtures)).size===saved.fixtures.length &&
    ids(saved.fixtures).every(id=>typeof id==='string'&&id.length>0) &&
    equal(ids(saved.fixtures),ids(current.fixtures)),'canonical_replay_identity_drift');
  const changes=[];
  for(let i=0;i<saved.fixtures.length;i++) {
    const before=saved.fixtures[i],after=current.fixtures[i];
    check(equal(frozen(before),frozen(after)),'canonical_replay_frozen_field_drift');
    if(equal(before,after))continue;
    const native=after.providerIds?.flashscore;
    check(after.source==='flashscore'&&typeof native==='string'&&native.length>0 &&
      after.sourceId===native&&after.sourceMatchId===native,'canonical_replay_native_binding');
    check(['STATUS_SCHEDULED','SCHEDULED','NS'].includes(before.status) &&
      before.scoreHome==null&&before.scoreAway==null && after.status==='FT'&&
      after.statusType==='STATUS_FINAL'&&after.rawStatus==='STATUS_FINAL'&&after.minute==='FT'&&
      [after.scoreHome,after.scoreAway].every(n=>Number.isSafeInteger(n)&&n>=0),
      'canonical_replay_terminal_transition_denied');
    check(Number.isFinite(Date.parse(after.lastSeenAt))&&
      Date.parse(after.lastSeenAt)>=Date.parse(before.lastSeenAt),'canonical_replay_observation_regressed');
    changes.push({canonicalId:after.canonicalId,nativeId:native,score:[after.scoreHome,after.scoreAway]});
  }
  if(!equal(saved,current)) {
    const proof=current.sourceMeta?.flashscoreFinalRefresh;
    check(changes.length>0&&proof?.matchedBy==='exact_source_id'&&
      proof.requestedDayKey===current.dayKey&&Array.isArray(proof.offsets)&&proof.offsets.length>0&&
      proof.offsets.every(Number.isInteger)&&Date.parse(proof.mergedAt)===Date.parse(current.updatedAt),
      'canonical_replay_refresh_proof_missing');
  }
  return {schema:'ai-matchlab.canonical-terminal-replay.v1',savedSha256:digest(savedBytes),
    currentSha256:digest(currentBytes),changes,canonicalWriteAuthorized:false,publicationAuthorized:false};
}
