import fs from 'node:fs';
import path from 'node:path';
import {buildReplayCoverage} from '../core/replay-reconciliation-coverage.mjs';
const root=process.env.RUNNER_TEMP,producerCommit=process.env.GITHUB_SHA;
if(!root||!/^[a-f0-9]{40}$/.test(producerCommit||''))throw Error('CI binding required');
const result=buildReplayCoverage({producerCommit,
 auditBytes:fs.readFileSync(path.join(root,'canonical-reconciliation.json')),
 espnBytes:fs.readFileSync(path.join(root,'espn-bounded-truth-qualification.json')),
 flashscoreBytes:fs.readFileSync(path.join(root,'independent-flashscore-observations.json')),
 readSaved:p=>fs.readFileSync(path.join(root,path.basename(p))),
 readCurrent:p=>fs.readFileSync(p)});
fs.writeFileSync(path.join(root,'replay-reconciliation-coverage.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify(result.summary));
