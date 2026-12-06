import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyRecoveryReplay} from '../core/bounded-value-recovery-admission.js';
const admission={eligible:true,dayKey:'2026-12-06',runId:123,runAttempt:2,sourceSha:'a'.repeat(40)};
const entry={runId:123,runAttempt:2,sourceSha:admission.sourceSha,state:'REPAIR_COMMITTED'};
const ledger=(attempts=[entry])=>({schema:'ai-matchlab.bounded-recovery-attempt.v1',dayKey:admission.dayKey,attempts});
test('absent ledger permits first application',()=>assert.deepEqual(classifyRecoveryReplay(null,admission),{apply:true,reason:'NO_PREVIOUS_RECOVERY_RECEIPT'}));
test('same committed attempt cannot reapply',()=>assert.deepEqual(classifyRecoveryReplay(ledger(),admission),{apply:false,reason:'RECOVERY_ATTEMPT_ALREADY_COMMITTED'}));
test('new run and new attempt are independently eligible',()=>{
 for(const a of [{...admission,runId:124},{...admission,runAttempt:3}])assert.deepEqual(classifyRecoveryReplay(ledger(),a),{apply:true,reason:'NEW_RECOVERY_ATTEMPT'});
});
for(const [name,value,reason] of [
 ['source conflict',ledger([{...entry,sourceSha:'b'.repeat(40)}]),'RECOVERY_ATTEMPT_SOURCE_CONFLICT'],
 ['duplicate attempt',ledger([entry,entry]),'DUPLICATE_RECOVERY_ATTEMPT_ENTRY'],
 ['uncommitted entry',ledger([{...entry,state:'STARTED'}]),'INVALID_RECOVERY_ATTEMPT_ENTRY'],
 ['invalid attempt',ledger([{...entry,runAttempt:0}]),'INVALID_RECOVERY_ATTEMPT_ENTRY'],
 ['invalid source',ledger([{...entry,sourceSha:'invalid'}]),'INVALID_RECOVERY_ATTEMPT_ENTRY'],
 ['wrong day',{...ledger(),dayKey:'2026-12-05'},'INVALID_RECOVERY_ATTEMPT_LEDGER'],
 ['wrong schema',{...ledger(),schema:'unknown'},'INVALID_RECOVERY_ATTEMPT_LEDGER'],
 ['missing attempts',{...ledger(),attempts:null},'INVALID_RECOVERY_ATTEMPT_LEDGER'],
 ['undefined ledger',undefined,'INVALID_RECOVERY_ATTEMPT_LEDGER']
])test(name,()=>assert.throws(()=>classifyRecoveryReplay(value,admission),new RegExp(reason)));
test('ineligible admission cannot acquire replay authority',()=>assert.throws(()=>classifyRecoveryReplay(null,{...admission,eligible:false}),/INVALID_RECOVERY_ADMISSION/));
