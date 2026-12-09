import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyThreePlanRfc3161} from './three-plan-research-report-rfc3161.js';
test('timestamp verifier rejects absent trust and malformed inputs before execution',()=>{
 assert.throws(()=>verifyThreePlanRfc3161({}),/inputs/);
 const b=Buffer.from('not a token');
 assert.throws(()=>verifyThreePlanRfc3161({subjectBytes:b,responseBytes:b,requestBytes:b,caPem:'bad',caSha256:'0'.repeat(64),policyOid:'1.2.3',maximumAccuracyMs:1000}),/inputs/);
});
