import {execFileSync} from 'node:child_process';
import {qualifyPlanCInterruptedEquivalence} from '../core/daily-resume-plan-c-equivalence.mjs';
const dayKey=process.argv[2];
if(!/^\d{4}-\d{2}-\d{2}$/.test(dayKey||''))throw Error('qualification_day_required');
console.log(JSON.stringify(await qualifyPlanCInterruptedEquivalence({
  predictionRoot:'data/plan-c-shadow/frozen/i2b-20260825',truthRoot:'data/canonical-fixtures',
  dayKey,producerCommit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
  generatedAt:dayKey+'T23:00:00.000Z'
}),null,2));
