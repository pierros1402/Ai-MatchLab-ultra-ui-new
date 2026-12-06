import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyRecoveryWrite} from '../core/bounded-value-recovery-write-boundary.js';
const day='2026-12-06',root='data/deploy-snapshots/'+day+'/',id='cid_test_1';
const check=(path,status='M')=>classifyRecoveryWrite({day,path,status,assessmentIds:[id],detailIds:[id]});
const cases=[
 [root+'manifest.json','M','PUBLISH'],
 [root+'odds.json','M','PUBLISH'],
 [root+'value-data-recovery.json','A','PUBLISH'],
 [root+'invariant-report.json','M','PUBLISH'],
 ['data/foundation-integrity/'+day+'.json','M','PUBLISH'],
 ['data/build-reports/'+day+'.json','M','PUBLISH'],
 [root+'details/'+id+'.json','M','PUBLISH'],
 ['data/details/'+day+'/'+id+'.json','A','CUSTODY'],
 ['data/odds-memory/'+id+'.json','A','PUBLISH'],
 [root+'value.json','M','DENY'],
 [root+'value-audit.json','M','DENY'],
 ['data/deploy-snapshots/latest.json','M','DENY'],
 ['data/canonical-fixtures/'+day+'/eng.1.json','M','DENY'],
 ['data/value-plans/'+day+'/plan-a.json','M','DENY'],
 ['data/value-unified/'+day+'/public-plan.json','M','DENY'],
 ['data/final-results/'+day+'/'+id+'.json','A','DENY'],
 [root+'fixtures.json','M','DENY'],
 [root+'details/cid_other.json','M','DENY'],
 ['data/odds-memory/cid_other.json','M','DENY'],
 ['data/details/2026-12-05/'+id+'.json','A','DENY'],
 [root+'details/'+id+'.json','D','DENY'],
 [root+'manifest.json','D','DENY'],
 [root+'manifest.json','R','DENY'],
 [root+'../manifest.json','M','DENY'],
 [root+'details//'+id+'.json','M','DENY'],
 [root+'details\\'+id+'.json','M','DENY'],
 ['engine-v1/jobs/recover-value-data-day.js','M','DENY']
];
for(const [path,status,expected] of cases)test(status+' '+path+' -> '+expected,()=>assert.equal(check(path,status),expected));
test('invalid calendar day rejected',()=>assert.throws(()=>classifyRecoveryWrite({day:'2026-02-30',path:root+'manifest.json',status:'M'}),/INVALID_RECOVERY_DAY/));
