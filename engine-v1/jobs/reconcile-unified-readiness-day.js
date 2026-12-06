import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {resolveDataPath} from '../storage/data-root.js';
import {athensDayKey} from '../core/daykey.js';
import {buildValueFixtureUniverse} from '../core/value-fixture-universe.js';
import {buildValueCoverageReportDay} from './build-value-coverage-report-day.js';
import {buildValuePlanComparisonDay} from './build-value-plan-comparison-day.js';
import {refreshUnifiedProductionProjection} from './build-unified-production-day.js';
import {validateProductionProjection} from '../value/unified-production-journal.js';
import {writeHistoryJsonAtomic} from '../storage/history-preservation.js';
import {verifyReadinessPublication} from './verify-unified-readiness-publication.js';

export function coverageMatchesUniverse(report,day,universe){
  return report?.ok===true && report.dayKey===day &&
    report.source?.fixtureUniverse?.hash===universe.hash &&
    report.source.fixtureUniverse.count===universe.count &&
    Array.isArray(report.rows) &&
    report.rows.every(r=>typeof r.canonicalId==='string'||typeof r.matchId==='string') &&
    new Set(report.rows.map(r=>r.canonicalId||r.matchId)).size===report.rows.length;
}
export async function reconcileUnifiedReadiness(day,{
  today=athensDayKey(), universe=buildValueFixtureUniverse,
  read=(...parts)=>JSON.parse(fs.readFileSync(resolveDataPath(...parts),'utf8')),
  buildCoverage=buildValueCoverageReportDay, buildComparison=buildValuePlanComparisonDay,
  refreshProjection=refreshUnifiedProductionProjection,
  validateProjection=validateProductionProjection,
  persist=(parts,body)=>writeHistoryJsonAtomic(resolveDataPath(...parts),body)
}={}){
  assert.match(day,/^\d{4}-\d{2}-\d{2}$/);
  const current=universe(day);
  const coveragePath=['value','_coverage-reports',day+'.json'];
  let coverage=null;
  try{coverage=read(...coveragePath);}catch(error){if(error.code!=='ENOENT'&&!(error instanceof SyntaxError))throw error;}
  if(!coverageMatchesUniverse(coverage,day,current)){
    assert.equal(day,today,'historical coverage requires preserved evidence; do not reconstruct it from current inputs');
    await buildCoverage(day,{buildUniverse:()=>structuredClone(current)});
    coverage=read(...coveragePath);
  }
  assert.ok(coverageMatchesUniverse(coverage,day,current),'coverage remains invalid after recovery');
  const comparison=buildComparison(day,{write:false});
  assert.equal(comparison.ok,true,'comparison build failed');
  const readiness=comparison.dataReadiness;
  assert.equal(readiness?.fixtureUniverse?.hash,current.hash,'fixture universe changed during reconciliation');
  assert.equal(refreshProjection(day,{readiness}).status,'AVAILABLE','production projection unavailable');
  const plan=validateProjection(read('value-unified',day,'public-plan.json'),day);
  // Only derived diagnostics/projection are reconciled. The immutable journal
  // and frozen plan sources are never rewritten by this coordinator.
  comparison.unifiedPlan=plan;
  const verdict=verifyReadinessPublication(day,{coverage,readiness,comparison,plan});
  assert.equal(universe(day).hash,current.hash,'fixture universe drifted before persistence');
  persist(['value-data-readiness',day+'.json'],readiness);
  persist(['value-comparison',day+'.json'],comparison);
  return verdict;
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  console.log(JSON.stringify(await reconcileUnifiedReadiness(process.argv[2])));
}
