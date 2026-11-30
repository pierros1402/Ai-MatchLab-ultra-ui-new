import fs from 'node:fs';
import path from 'node:path';
import {revalidateRetainedFlashscore} from '../core/replay-flashscore-observation-custody.mjs';
const root=process.env.RUNNER_TEMP;
const read=n=>fs.readFileSync(path.join(root,n));
const result=revalidateRetainedFlashscore({priorAuditBytes:read('retained-flashscore/canonical-reconciliation.json'),priorReportBytes:read('retained-flashscore/independent-flashscore-observations.json'),currentAuditBytes:read('canonical-reconciliation.json'),currentReportBytes:read('independent-flashscore-observations.json'),priorProducerCommit:process.env.RETAINED_FLASH_PRODUCER_COMMIT,currentProducerCommit:process.env.GITHUB_SHA,readSaved:p=>read(path.basename(p)),readCurrent:p=>fs.readFileSync(p)});
fs.writeFileSync(path.join(root,'flashscore-observation-custody.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify({historicalRequalified:result.rows.filter(r=>r.historicalEvidenceRequalified).length,decisions:result.rows.filter(r=>r.historicalEvidenceRequalified).map(r=>({canonicalId:r.canonicalId,decision:r.decision})),admissionOverrideAuthorized:false}));
