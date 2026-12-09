import { buildMarketSelectedPlanAObservation } from './market-selected-plan-a-observation.js';
import { persistMarketSelectedPlanACandidate } from './market-selected-plan-a-capture-store.js';
import { digest,signature } from './unified-shadow.js';
import { assertValueFixtureUniverseParity,buildValueFixtureUniverse,valueFixtureUniverseContract } from '../core/value-fixture-universe.js';

/** Candidate producer boundary. Uses the same compute-only input envelope as
 * the existing production producer; does not invoke models or publish picks. */
export function captureMarketSelectedPlanAFromProducer({day,now,sources,fixtures,inputFiles,run,root}){
  if(typeof root!=='string'||!root.trim()||!Array.isArray(fixtures)||!Array.isArray(inputFiles)||inputFiles.length!==9)throw Error('market_plan_a_producer_input_invalid');
  const files=new Map();
  let total=0;
  for(const file of inputFiles){
    if(typeof file?.path!=='string'||files.has(file.path)||typeof file.rawUtf8!=='string')throw Error('market_plan_a_producer_file_invalid');
    const raw=Buffer.from(file.rawUtf8,'utf8');
    if(raw.length!==file.bytes||digest(raw)!==file.sha256)throw Error('market_plan_a_producer_file_hash_mismatch');
    total+=raw.length;files.set(file.path,JSON.parse(file.rawUtf8));
  }
  if(total>32*1024*1024)throw Error('market_plan_a_producer_size_exceeded');
  if(!files.has('canonical-fixture-read-view.json')||signature(files.get('canonical-fixture-read-view.json'))!==signature(fixtures))throw Error('market_plan_a_producer_fixture_copy_mismatch');
  const universe=valueFixtureUniverseContract(buildValueFixtureUniverse(day,{fixtures}));
  let sharedPrefix=null;
  for(const plan of ['A','A2','B','B2']){
    for(const [suffix,body] of [['',sources?.[plan]?.plan],['-audit',sources?.[plan]?.audit]]){
      const name=plan.toLowerCase()+suffix+'.json';
      const matches=[...files.keys()].filter(k=>/^computed-inputs\/[a-zA-Z0-9_-]+\/[a-z0-9-]+\.json$/.test(k)&&k.endsWith('/'+name));
      if(matches.length!==1||!body||signature(files.get(matches[0]))!==signature(body))throw Error('market_plan_a_producer_source_copy_mismatch:'+name);
      const prefix=matches[0].slice(0,-name.length);
      if(sharedPrefix!==null&&sharedPrefix!==prefix)throw Error('market_plan_a_producer_run_mismatch');
      sharedPrefix=prefix;
    }
    const audit=sources[plan].audit;
    if(sources[plan].producerAudit&&signature(sources[plan].producerAudit)!==signature(audit))throw Error('market_plan_a_producer_audit_copy_mismatch');
    assertValueFixtureUniverseParity(universe,audit.fixtureUniverse||audit.membership?.fixtureUniverse);
  }
  const observation=buildMarketSelectedPlanAObservation({day,now,sources,fixtures,inputFiles,run});
  // Source copies may contain sensitive runtime fields. Refuse them before writing.
  JSON.stringify(observation,(key,item)=>{
    if(/^(?:api[_-]?key|authorization|password|credentials?|secrets?|access[_-]?token|cookies?)$/i.test(key)&&item!=null&&item!=='')throw Error('market_plan_a_credential_field');
    if(typeof item==='string'&&/[?&](?:api[_-]?key|access_token)=/i.test(item))throw Error('market_plan_a_credential_query');
    return item;
  });
  // Inspect decoded copies as well: JSON strings are not traversed by a replacer.
  for(const body of files.values())JSON.stringify(body,(key,item)=>{
    if(/^(?:api[_-]?key|authorization|password|credentials?|secrets?|access[_-]?token|cookies?)$/i.test(key)&&item!=null&&item!=='')throw Error('market_plan_a_credential_field');
    if(typeof item==='string'&&/[?&](?:api[_-]?key|access_token)=/i.test(item))throw Error('market_plan_a_credential_query');
    return item;
  });
  return persistMarketSelectedPlanACandidate(root,observation);
}
