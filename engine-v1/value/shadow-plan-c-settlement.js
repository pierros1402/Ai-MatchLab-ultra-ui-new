import { validateShadowPlanCObservation } from './shadow-plan-c.js';
import { verifyShadowPlanCGitCustody } from './shadow-plan-c-git-custody.js';
import { evaluatePickResult, resolveVerifiedFinalScore, buildComparisonFinalResultProvenance, buildComparisonNonPlayedProvenance } from '../jobs/build-value-plan-comparison-day.js';
import { isValueSettlementVoidState, verifiedFinalVetoReason, isPlayedFinal } from '../core/non-played-state.js';
import { signature } from './unified-shadow.js';

function exactIndex(rows){
  if(!Array.isArray(rows))throw Error('shadow_plan_c_truth_rows_missing');
  const map=new Map(), ambiguous=new Set();
  for(const row of rows){
    const id=row?.canonicalId||row?.canonicalMatchId||row?.matchId;
    if(typeof id!=='string'||!/^cid_[A-Za-z0-9_]+$/.test(id))continue;
    if(map.has(id)){ambiguous.add(id);continue;}map.set(id,row);
  }
  return {map,ambiguous};
}
/** Candidate settlement only. Inputs must be canonical and verified-result store rows,
 * never display snapshots or comparison picks. A separate producer must bind store provenance. */
export function settleShadowPlanCCandidate({observation,custodyInput,canonicalFixtures,verifiedResults}){
  validateShadowPlanCObservation(observation);
  const proof=verifyShadowPlanCGitCustody(custodyInput);
  if(proof.observationSignature!==observation.observationSignature)throw Error('shadow_plan_c_settlement_custody_mismatch');
  const fixtures=exactIndex(canonicalFixtures),results=exactIndex(verifiedResults);
  const rows=observation.picks.map(p=>{
    const id=p.canonicalMatchId,f=fixtures.map.get(id),v=results.map.get(id);
    let result='UNRESOLVED',finalScore=null,finalResultProvenance=null,reason='verified_final_missing';
    if(fixtures.ambiguous.has(id)||results.ambiguous.has(id))reason='ambiguous_truth_identity';
    else if(!f||Date.parse(f.kickoffUtc)!==Date.parse(p.kickoffUtc))reason='canonical_fixture_binding_missing';
    else if(isValueSettlementVoidState(f)){
      if(v?.verifiedFinalTruth===true)reason='non_played_final_truth_conflict';
      else{result='VOID';reason=null;finalResultProvenance=buildComparisonNonPlayedProvenance(f);}
    }else if(verifiedFinalVetoReason(f))reason='canonical_final_veto';
    else if(!isPlayedFinal(f))reason='canonical_not_played_final';
    else if(v?.verifiedFinalTruth===true&&v.matchId===id&&Number.isFinite(Date.parse(v.generatedAt))&&Date.parse(v.generatedAt)>Date.parse(p.kickoffUtc)){
      const score=resolveVerifiedFinalScore(v),win=evaluatePickResult(p,v);
      if(score&&Number.isInteger(score.homeScore)&&Number.isInteger(score.awayScore)&&score.homeScore>=0&&score.awayScore>=0&&
        score.scoreKey===score.homeScore+'-'+score.awayScore&&
        (f.scoreHome==null||f.scoreHome===score.homeScore)&&(f.scoreAway==null||f.scoreAway===score.awayScore)&&typeof win==='boolean'){
        result=win?'WIN':'LOSS';reason=null;finalScore=score;finalResultProvenance=buildComparisonFinalResultProvenance(v);
      }else reason='verified_final_score_conflict_or_invalid';
    }
    return {canonicalMatchId:id,terminalStatus:f?.status??null,market:p.market,pick:p.pick,kickoffUtc:p.kickoffUtc,families:p.families,sourceScores:p.sourceScores,result,reason,finalScore,finalResultProvenance};
  });
  const wins=rows.filter(x=>x.result==='WIN').length,losses=rows.filter(x=>x.result==='LOSS').length;
  const body={schema:'ai-matchlab.shadow-plan-c-settlement-candidate.v1',date:observation.date,observationSignature:observation.observationSignature,
    custody:proof,publicationAuthorized:false,truthStoreBindingCertified:false,zeroPicksCertified:false,policyId:observation.policyId,policySha256:observation.policySha256,rows,summary:{picks:rows.length,wins,losses,settled:wins+losses,voids:rows.filter(x=>x.result==='VOID').length,unresolved:rows.filter(x=>x.result==='UNRESOLVED').length,hitRate:wins+losses?wins/(wins+losses):null}};
  return {...body,reportSignature:signature(body)};
}
