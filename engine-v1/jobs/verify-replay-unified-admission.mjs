import fs from 'node:fs';
import path from 'node:path';
import {unifyReplayAdmission} from '../core/replay-unified-admission.mjs';
const root=process.env.RUNNER_TEMP,day=process.env.DAY_KEY;
if(!root||!/^\d{4}-\d{2}-\d{2}$/.test(day||''))throw Error('runner binding');
const read=name=>fs.readFileSync(path.join(root,name));
const auditBytes=read('canonical-reconciliation.json');
const inventory=JSON.parse(read('replay-canonical-inventory.json'));
const result=unifyReplayAdmission({auditBytes,espnBytes:read('espn-bounded-truth-qualification.json'),flashscoreBytes:read('independent-flashscore-observations.json'),coverageBytes:read('replay-reconciliation-coverage.json'),lineageBytes:read('flashscore-persisted-lineage.json'),producerCommit:process.env.GITHUB_SHA,sourceTruthCommit:process.env.SOURCE_TRUTH_COMMIT,inventory,
readSaved:p=>fs.readFileSync(path.join(root,path.basename(p))),readCurrent:p=>fs.readFileSync(p)});
fs.writeFileSync(path.join(root,'replay-unified-admission.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify(result.summary));
if(!result.runnerReplayAuthorized)throw Error('unified_replay_admission_denied');
