import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {createThreePlanIssuerHttpServer} from '../value/three-plan-research-report-combined-issuer-http.js';
import {buildMarketSelectedPlanAObservation} from '../value/market-selected-plan-a-observation.js';
import {persistMarketSelectedPlanACandidate} from '../value/market-selected-plan-a-capture-store.js';
import {persistCommonMatchPlanBFromSharedCandidate} from '../value/common-match-plan-b-capture-store.js';
import {persistShadowPlanCFromSharedCandidate} from '../value/shadow-plan-c-capture-store.js';
import {buildThreePlanReceiptInventory} from '../value/three-plan-research-report-receipt-inventory.js';
import {buildThreePlanTimestampSubject} from '../value/three-plan-research-report-timestamp-subject.js';
import {verifyThreePlanCombinedEvidence} from '../value/three-plan-research-report-combined-evidence.js';
import {storeThreePlanCombinedEvidence,readThreePlanCombinedEvidence} from '../value/three-plan-research-report-combined-store.js';
import {loadThreePlanCombinedTrust} from '../value/three-plan-research-report-combined-trust.js';
import {collectThreePlanCombinedEvidence} from '../value/three-plan-research-report-combined-collector.js';
import {createThreePlanCombinedIssuerService} from '../value/three-plan-research-report-combined-issuer-service.js';
import {createThreePlanCombinedIssuer} from '../value/three-plan-research-report-combined-issuer.js';
const mode=process.argv[2];
if(process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_EVENT_NAME!=='pull_request'||process.env.GITHUB_REPOSITORY!=='pierros1402/Ai-MatchLab-ultra-ui-new'||!['prepare','verify'].includes(mode))throw Error('isolated PR qualification only');
const base=path.join(process.env.RUNNER_TEMP,'abc-combined-qualification'),repoRoot=path.join(base,'repo'),expectedRepository=process.env.GITHUB_REPOSITORY;
const git=(...args)=>execFileSync('git',['-C',repoRoot,...args],{encoding:'utf8'}).trim();
const commit=()=>{git('add','.');git('commit','-qm','isolated synthetic candidate');};
const read=n=>fs.readFileSync(path.join(base,n));
if(mode==='prepare'){
 fs.mkdirSync(base);fs.mkdirSync(repoRoot);git('init','-q');git('config','user.name','Probe');git('config','user.email','probe@example.invalid');git('config','commit.gpgsign','false');
 const now=new Date().toISOString(),kickoffUtc=new Date(Date.now()+3600000).toISOString(),day=kickoffUtc.slice(0,10),cid='cid_abc_qualification_'+day.replaceAll('-','');
 const fixture={canonicalId:cid,dayKey:day,kickoffUtc,status:'NS',leagueSlug:'eng.1',homeTeam:'Synthetic Home',awayTeam:'Synthetic Away'};
 const row=(market,pick)=>({canonicalMatchId:cid,market,pick,kickoffUtc,score:.8,modelProb:.8});
 const common=row('BTTS','yes'),over=row('OU25','over'),home=row('1X2','home');
 const audit={date:day,ok:true,fixtureUniverse:{count:1,hash:'test'},evaluationAccounting:{complete:true,inputGapFixtures:0}};
 const selections={A:[common],A2:[common,home],B:[common,over],B2:[common,over]};
 const sources=Object.fromEntries(Object.entries(selections).map(([k,picks])=>[k,{plan:{date:day,ok:true,count:picks.length,picks,generatedAt:now},audit}]));
 // Git commit times have second granularity; allow generatedAt to precede commit.
 const capture=buildMarketSelectedPlanAObservation({day,now:new Date(Math.floor(Date.parse(now)/1000)*1000).toISOString(),sources:Object.fromEntries(Object.entries(sources).map(([k,v])=>[k,{...v,plan:{...v.plan,generatedAt:new Date(Math.floor(Date.parse(now)/1000)*1000).toISOString()}}])),fixtures:[fixture]});
 const a=persistMarketSelectedPlanACandidate(path.join(repoRoot,'data'),capture);commit();
 persistCommonMatchPlanBFromSharedCandidate({root:path.join(repoRoot,'data'),sourceFile:a.file,sourceSha256:a.sha256});commit();
 persistShadowPlanCFromSharedCandidate({root:path.join(repoRoot,'data'),sourceFile:a.file,sourceSha256:a.sha256});commit();
 const scope={repoRoot,head:git('rev-parse','HEAD'),day,expectedRepository};
 const inventory=buildThreePlanReceiptInventory(scope);assert.equal(inventory.requests.length,3);
 for(const request of inventory.requests){const subject=buildThreePlanTimestampSubject({...scope,request});fs.writeFileSync(path.join(base,subject.plan+'.json'),JSON.stringify(subject)+'\n',{flag:'wx'});}
 fs.writeFileSync(path.join(base,'scope.json'),JSON.stringify({...scope,requests:inventory.requests})+'\n',{flag:'wx'});
}else{
 const scope=JSON.parse(read('scope.json')),results=[];
 const root=path.join(base,'store'),checkpointRoot=path.join(base,'checkpoints');fs.mkdirSync(root);fs.mkdirSync(checkpointRoot);
 assert.equal(scope.repoRoot,repoRoot);assert.equal(scope.head,git('rev-parse','HEAD'));
 const caPem=read('root.pem').toString('utf8');
 const probeTrust={repository:expectedRepository,workflow:'.github/workflows/three-plan-combined-qualification.yml',sourceCommit:process.env.GITHUB_SHA,caPem,caSha256:createHash('sha256').update(caPem).digest('hex'),policyOid:'2.16.840.1.114412.7.1',maximumAccuracyMs:10000};
 // Synthetic admission exercises the loader; no production approval is implied.
 const writePinned=(name,value)=>{const file=path.join(base,name);const bytes=Buffer.from(value);fs.writeFileSync(file,bytes,{flag:'wx'});return {file,sha:createHash('sha256').update(bytes).digest('hex')};};
 const accuracy=writePinned('accuracy-probe.txt','Qualification-only assumed 10000 ms; not an approved TSA accuracy contract.');
 const custody=writePinned('custody-probe.txt','Qualification-only hosted workflow; not independent remote observation.');
 const {caPem:ignored,...policy}=probeTrust;
 const admission=writePinned('admission-probe.json',JSON.stringify({...policy,schema:'ai-matchlab.three-plan-combined-admission.v1',purpose:'COMBINED_RESEARCH_EVIDENCE_ONLY',accuracyEvidenceSha256:accuracy.sha,custodyEvidenceSha256:custody.sha}));
 const env={AIML_THREE_PLAN_COMBINED_ADMISSION_FILE:admission.file,AIML_THREE_PLAN_COMBINED_ADMISSION_SHA256:admission.sha,AIML_THREE_PLAN_COMBINED_CA_FILE:path.join(base,'root.pem'),AIML_THREE_PLAN_COMBINED_ACCURACY_EVIDENCE_FILE:accuracy.file,AIML_THREE_PLAN_COMBINED_CUSTODY_EVIDENCE_FILE:custody.file};
 assert.throws(()=>loadThreePlanCombinedTrust({expectedRepository,env:{}}),/required/);
 assert.throws(()=>loadThreePlanCombinedTrust({expectedRepository,env:{...env,AIML_THREE_PLAN_COMBINED_ADMISSION_SHA256:'0'.repeat(64)}}),/pin/);
 assert.throws(()=>loadThreePlanCombinedTrust({expectedRepository:'other/repo',env}),/binding/);
 const trust=loadThreePlanCombinedTrust({expectedRepository,env});
 assert.equal(trust.admissionStatus,'OPERATOR_PIN_MATCHED');assert.equal(trust.publicationAuthorized,false);
 for(const request of scope.requests){
  const subject=buildThreePlanTimestampSubject({...scope,request}),plan=subject.plan;
  const input={...scope,request,trust,bundleBytes:read(plan+'.bundle'),requestBytes:read(plan+'.tsq'),responseBytes:read(plan+'.tsr')};
  const result=verifyThreePlanCombinedEvidence(input);
  assert.equal(result.status,'COMBINED_RESEARCH_EVIDENCE_VERIFIED');assert.equal(result.publicationAuthorized,false);assert.equal(result.independentRemoteObservationVerified,false);
  assert.throws(()=>verifyThreePlanCombinedEvidence({...input,bundleBytes:Buffer.concat([input.bundleBytes,Buffer.from(' ')])}));
  const storage={...input,root,checkpointRoot,env:{AIML_THREE_PLAN_COMBINED_STORE_ENABLED:'1'}};
  assert.equal(storeThreePlanCombinedEvidence({...storage,env:{}}).status,'DISABLED');
  assert.throws(()=>storeThreePlanCombinedEvidence({...storage,root:repoRoot}),/overlap/);
  const saved=storeThreePlanCombinedEvidence(storage);assert.equal(saved.storageStatus,'CREATED');
  const reused=readThreePlanCombinedEvidence(storage);assert.equal(reused.sha256,saved.sha256);
  assert.equal(storeThreePlanCombinedEvidence(storage).storageStatus,'REUSED');
  results.push({plan,...result,storageStatus:saved.storageStatus,storageSha256:saved.sha256});
 }
 const collectedRoot=path.join(base,'collected');fs.mkdirSync(collectedRoot);
 const args={scope,root:collectedRoot,checkpointRoot,env:{...env,AIML_THREE_PLAN_COMBINED_COLLECTION_ENABLED:'1',AIML_THREE_PLAN_COMBINED_STORE_ENABLED:'1'}};
 assert.equal((await collectThreePlanCombinedEvidence({...args,env:{}})).status,'DISABLED');
 let issued=0;
 const collected=await collectThreePlanCombinedEvidence({...args,issue:({subject,subjectBytes})=>{
  issued++;assert.deepEqual(subjectBytes,read(subject.plan+'.json'));
  return {bundleBytes:read(subject.plan+'.bundle'),requestBytes:read(subject.plan+'.tsq'),responseBytes:read(subject.plan+'.tsr')};
 }});
 assert.equal(collected.status,'COMBINED_RESEARCH_COLLECTION_VERIFIED');
 assert.equal(issued,3);assert.equal(collected.entries.length,3);
 assert(collected.entries.every(e=>e.storageStatus==='CREATED'));
 const replay=await collectThreePlanCombinedEvidence({...args,issue:()=>{throw Error('unexpected reissuance');}});
 assert(replay.entries.every(e=>e.storageStatus==='REUSED'));
 assert.deepEqual(replay.entries.map(e=>e.storageSha256),collected.entries.map(e=>e.storageSha256));
 assert.equal(replay.publicationAuthorized,false);
 fs.writeFileSync(path.join(base,'collection.json'),JSON.stringify(replay,null,2)+'\n',{flag:'wx'});
 const serviceRoot=path.join(base,'issuer-service');fs.mkdirSync(serviceRoot);
 const serviceEnv={...env,AIML_THREE_PLAN_COMBINED_ISSUER_SERVER_ENABLED:'1',AIML_THREE_PLAN_COMBINED_STORE_ENABLED:'1'};
 const serviceGit=a=>a[0]==='remote'?'https://github.com/'+expectedRepository+'.git':a[0]==='ls-remote'?scope.head+' refs/heads/main':a[1]==='--is-shallow-repository'?'false':git(...a);
 let serviceIssues=0;
 const service=createThreePlanCombinedIssuerService({repoRoot,checkpointRoot,root:serviceRoot,expectedRepository,env:serviceEnv,git:serviceGit,issue:async({subject})=>{serviceIssues++;return {bundleBytes:read(subject.plan+'.bundle'),requestBytes:read(subject.plan+'.tsq'),responseBytes:read(subject.plan+'.tsr')};}});
 assert.equal((await service(Buffer.from('{}'))).status,409);
 assert.equal(serviceIssues,0);
 const client=createThreePlanCombinedIssuer({env:{AIML_THREE_PLAN_COMBINED_ISSUER_ENABLED:'1',AIML_THREE_PLAN_COMBINED_ISSUER_URL:'https://issuer.example.invalid/proofs'},transport:async(url,opt)=>{const r=await service(Buffer.from(opt.body));return new Response(JSON.stringify(r.body),{status:r.status,headers:{'Content-Type':'application/json'}});}});
 for(const request of scope.requests){
  const subject=buildThreePlanTimestampSubject({...scope,request}),subjectBytes=Buffer.from(JSON.stringify(subject)+'\n');
  const first=await client({request,subject,subjectBytes});
  assert.deepEqual(first.bundleBytes,read(subject.plan+'.bundle'));
  const second=await client({request,subject,subjectBytes});
  assert.deepEqual(second,first);
 }
 assert.equal(serviceIssues,3);
 const token=randomBytes(32).toString('base64url');
 const http=createThreePlanIssuerHttpServer({service,env:{...serviceEnv,AIML_THREE_PLAN_COMBINED_ISSUER_TOKEN:token}});
 const address=await http.listen();
 try{
  const url='http://127.0.0.1:'+address.port+'/proofs';
  const request=scope.requests[0],subject=buildThreePlanTimestampSubject({...scope,request}),subjectBytes=Buffer.from(JSON.stringify(subject)+'\n');
  const body=JSON.stringify({schema:'ai-matchlab.three-plan-combined-issuer-request.v1',request,subject,subjectSha256:createHash('sha256').update(subjectBytes).digest('hex'),publicationAuthorized:false});
  const post=(auth,extra={})=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:auth}:{}),...extra},body});
  assert.equal((await post()).status,401);
  assert.equal((await post('Bearer wrong')).status,401);
  assert.equal((await post('Bearer '+token,{'Content-Type':'text/plain'})).status,415);
  assert.equal((await fetch(url)).status,405);
  const networkClient=createThreePlanCombinedIssuer({env:{AIML_THREE_PLAN_COMBINED_ISSUER_ENABLED:'1',AIML_THREE_PLAN_COMBINED_ISSUER_URL:'https://issuer.example.invalid/proofs',AIML_THREE_PLAN_COMBINED_ISSUER_TOKEN:token},transport:async(_url,opt)=>fetch(url,opt)});
  for(const request of scope.requests){
   const subject=buildThreePlanTimestampSubject({...scope,request}),subjectBytes=Buffer.from(JSON.stringify(subject)+'\n');
   const proof=await networkClient({request,subject,subjectBytes});
   assert.deepEqual(proof.bundleBytes,read(subject.plan+'.bundle'));
  }
  assert.equal(serviceIssues,3);
 }finally{await new Promise((resolve,reject)=>http.server.close(e=>e?reject(e):resolve()));}

 // Restart the service with a fresh process-local guard and reuse durable proofs.
 const restarted=createThreePlanCombinedIssuerService({repoRoot,checkpointRoot,root:serviceRoot,expectedRepository,env:serviceEnv,git:serviceGit,issue:async()=>{throw Error('unexpected duplicate issuance');}});
 const makeBody=request=>{const subject=buildThreePlanTimestampSubject({...scope,request});return Buffer.from(JSON.stringify({schema:'ai-matchlab.three-plan-combined-issuer-request.v1',request,subject,subjectSha256:createHash('sha256').update(JSON.stringify(subject)+'\n').digest('hex'),publicationAuthorized:false}));};
 for(const request of scope.requests)assert.equal((await restarted(makeBody(request))).status,200);
 const interruptedRoot=path.join(base,'interrupted-issuer');fs.mkdirSync(interruptedRoot);
 let attempts=0;
 const interrupted=()=>createThreePlanCombinedIssuerService({repoRoot,checkpointRoot,root:interruptedRoot,expectedRepository,env:serviceEnv,git:serviceGit,issue:async()=>{attempts++;throw Error('simulated ambiguous backend interruption');}});
 assert.equal((await interrupted()(makeBody(scope.requests[0]))).status,409);
 assert.equal((await interrupted()(makeBody(scope.requests[0]))).status,409);
 assert.equal(attempts,1);
 assert.equal(fs.readdirSync(interruptedRoot).filter(n=>n.endsWith('.intent')).length,1);
 // Reconcile an ambiguous operation using previously issued signed bytes.
 // Late recovery is permitted; late new issuance is never permitted.
 const late=()=>Date.now()+7200000;
 const recovered=createThreePlanCombinedIssuerService({repoRoot,checkpointRoot,root:interruptedRoot,expectedRepository,env:serviceEnv,git:serviceGit,now:late,issue:async()=>{throw Error('must not reissue');},reconcile:async({subject,operationId})=>{assert.match(operationId,/^[a-f0-9]{64}$/);return {bundleBytes:read(subject.plan+'.bundle'),requestBytes:read(subject.plan+'.tsq'),responseBytes:read(subject.plan+'.tsr')};}});
 assert.equal((await recovered(makeBody(scope.requests[0]))).status,200);
 assert.equal((await recovered(makeBody(scope.requests[0]))).status,200);
 assert.equal((await recovered(makeBody(scope.requests[1]))).status,409);
 assert.equal(attempts,1);
 // Independent candidates continue when one issuer operation is unavailable.
 const partialRoot=path.join(base,'partial-collection');fs.mkdirSync(partialRoot);
 const partialArgs={...args,root:partialRoot};
 const partial=await collectThreePlanCombinedEvidence({...partialArgs,issue:({subject})=>{
  if(subject.plan==='B')throw Error('simulated unavailable B');
  return {bundleBytes:read(subject.plan+'.bundle'),requestBytes:read(subject.plan+'.tsq'),responseBytes:read(subject.plan+'.tsr')};
 }});
 assert.equal(partial.status,'HOLD');assert.equal(partial.entries.length,2);assert.equal(partial.pending.length,1);
 let resumed=0;
 const completed=await collectThreePlanCombinedEvidence({...partialArgs,issue:({subject})=>{
  assert.equal(subject.plan,'B');resumed++;
  return {bundleBytes:read(subject.plan+'.bundle'),requestBytes:read(subject.plan+'.tsq'),responseBytes:read(subject.plan+'.tsr')};
 }});
 assert.equal(completed.status,'COMBINED_RESEARCH_COLLECTION_VERIFIED');assert.equal(resumed,1);
 assert.equal(completed.entries.filter(e=>e.storageStatus==='REUSED').length,2);
 // A-only original commit still allows exact A evidence, but no complete verdict.
 const incomplete=await collectThreePlanCombinedEvidence({...partialArgs,scope:{...scope,head:scope.requests[0].commit},issue:()=>{throw Error('unexpected issuance');}});
 assert.equal(incomplete.status,'HOLD');assert.equal(incomplete.entries.length,1);assert.deepEqual(incomplete.missingPlans,['B','C']);
 assert.equal(results.length,3);assert.equal(git('status','--porcelain'),'');
 fs.writeFileSync(path.join(base,'results.json'),JSON.stringify(results,null,2)+'\n',{flag:'wx'});
 // Portable replay evidence: preserve the original Git candidate commits,
 // exact policy inputs and genuine proof bytes, without credentials or .git config.
 git('bundle','create',path.join(base,'candidate-history.bundle'),'HEAD');
 git('bundle','verify',path.join(base,'candidate-history.bundle'));
 const archiveFiles=['candidate-history.bundle','scope.json','root.pem','accuracy-probe.txt','custody-probe.txt','admission-probe.json','results.json','collection.json',...['A','B','C'].flatMap(p=>[p+'.json',p+'.bundle',p+'.tsq',p+'.tsr'])];
 const manifest={schema:'ai-matchlab.combined-qualification-replay.v1',sourceCommit:process.env.GITHUB_SHA,originalCandidateHead:scope.head,publicationAuthorized:false,files:archiveFiles.map(name=>{const bytes=read(name);return {name,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};})};
 fs.writeFileSync(path.join(base,'replay-manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
 const replayRepo=path.join(base,'replay-repo');
 execFileSync('git',['clone','--quiet','--no-checkout',path.join(base,'candidate-history.bundle'),replayRepo]);
 execFileSync('git',['-C',replayRepo,'checkout','--quiet','--detach',scope.head]);
 for(const request of scope.requests){
  const replayScope={...scope,repoRoot:replayRepo};
  const subject=buildThreePlanTimestampSubject({...replayScope,request});
  assert.deepEqual(Buffer.from(JSON.stringify(subject)+'\n'),read(subject.plan+'.json'));
  const verified=verifyThreePlanCombinedEvidence({...replayScope,request,trust,bundleBytes:read(subject.plan+'.bundle'),requestBytes:read(subject.plan+'.tsq'),responseBytes:read(subject.plan+'.tsr')});
  assert.equal(verified.status,'COMBINED_RESEARCH_EVIDENCE_VERIFIED');
 }
}
