import test from 'node:test';
import assert from 'node:assert/strict';
import { interruptedOriginalFinalHold as hold, INTERRUPTED_ORIGINAL_ID as id } from './ukraine-interrupted-final-hold.js';
import { verifiedFinalVetoReason, isValueSettlementVoidState } from './non-played-state.js';
import { validatePrematchFinalForm } from './prematch-verified-final-form.js';
import { buildVerifiedHistoryDay } from '../jobs/append-finalized-day-to-history.js';
import { normalizeFinalResultData } from '../jobs/build-value-settlement-from-final-results-day.js';
import fs from 'node:fs';
const e=JSON.parse(fs.readFileSync(new URL('../../docs/history-coverage/20261217-ukraine-interrupted-occurrence.json',import.meta.url),'utf8'));
const [prior,completion]=e.records;
test('exact original ID held across identifier fields, unrelated and completion not held',()=>{
 for(const key of ['canonicalId','matchId','matchKey','id'])assert.equal(hold({[key]:id}),true);
 for(const row of [null,{},completion.canonical,completion.final,{matchId:'other',providerIds:{flashscore:e.native}}])assert.equal(hold(row),false);
});
test('original final export and settlement veto; never convert to void',()=>{
 assert.equal(verifiedFinalVetoReason(prior.canonical),'interrupted_occurrence_review_hold');
 assert.equal(isValueSettlementVoidState(prior.canonical),false);
 assert.equal(verifiedFinalVetoReason(completion.canonical),null);
 assert.equal(normalizeFinalResultData(prior.final,'prior.json'),null);
});
test('prematch consumer refuses original even if canonical score is changed to match',()=>{
 const c={...prior.canonical,scoreHome:1,scoreAway:0};
 assert.equal(validatePrematchFinalForm({providerMatchId:e.native},c,prior.final,Date.parse('2026-12-17T12:00:00Z')).reason,'INTERRUPTED_OCCURRENCE_REVIEW_HOLD');
});
test('history holds original without emitting a terminal row even if score parity is restored',()=>{
 const c={...prior.canonical,scoreHome:1,scoreAway:0};
 const r=buildVerifiedHistoryDay({dayKey:prior.day,canonicalRows:[c],finalResultRows:[prior.final],rebuiltAt:Date.parse('2026-12-17T12:00:00Z')});
 assert.equal(r.ok,false);assert.equal(r.rows.length,0);assert(r.errors.some(e=>e.reason==='interrupted_occurrence_review_hold'));
});
test('completion remains eligible for strict prematch validator',()=>{
 const c=completion.canonical,f=completion.final;
 const r=validatePrematchFinalForm({providerMatchId:e.native,leagueSlug:c.leagueSlug,kickoffUtc:c.kickoffUtc,scoreHome:2,scoreAway:0},c,f,Date.parse('2026-12-17T12:00:00Z'));
 assert.equal(r.ok,true,r.reason);
});
