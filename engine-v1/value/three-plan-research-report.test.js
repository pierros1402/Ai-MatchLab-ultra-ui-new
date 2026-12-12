import test from 'node:test';
import assert from 'node:assert/strict';
import {buildThreePlanResearchReport} from './three-plan-research-report.js';
const scope={startDay:'2026-12-07',endDay:'2026-12-08',anchorsByPlan:{}};
test('missing evidence yields explicit unavailable plans, never certified zeros',()=>{
 const r=buildThreePlanResearchReport(scope);
 assert.equal(r.status,'NOT_AVAILABLE');assert.equal(r.calendarDays,2);assert.equal(r.comparisonAvailable,false);
 assert.deepEqual(r.plans.map(p=>p.label),['Plan A','Plan B','Plan C']);
 assert(r.plans.every(p=>p.summary===null&&p.byMarket===null&&p.zeroPicksCertified===false));
 assert.equal(r.publicationAuthorized,false);assert.deepEqual(buildThreePlanResearchReport(scope),r);
});
test('malformed anchor is isolated and does not fabricate the other plans',()=>{
 const r=buildThreePlanResearchReport({...scope,anchorsByPlan:{B:[{day:'2026-12-07',expectedSignature:'invalid'}]}});
 assert.equal(r.status,'HOLD');assert.deepEqual(r.plans.map(p=>p.status),['NOT_AVAILABLE','HOLD','NOT_AVAILABLE']);
 assert(r.plans.every(p=>p.summary===null));assert.equal(r.comparisonAvailable,false);
});
test('invalid range and unknown plan keys are rejected',()=>{
 for(const patch of [{startDay:'2026-02-30'},{endDay:'2026-12-06'},{anchorsByPlan:{D:[]}}])assert.throws(()=>buildThreePlanResearchReport({...scope,...patch}),/abc_report_/);
});
test('pinned but unavailable checkpoint cannot become a zero-pick result',()=>{
 const r=buildThreePlanResearchReport({...scope,anchorsByPlan:{A:[{day:'2026-12-07',expectedSignature:'0'.repeat(64)}]}});
 assert.equal(r.plans[0].status,'HOLD');assert.equal(r.plans[0].summary,null);assert.equal(r.performanceCertified,false);
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {generateKeyPairSync,sign} from 'node:crypto';
import {digest} from './unified-shadow.js';
import {buildMarketSelectedPlanAObservation} from './market-selected-plan-a-observation.js';
import {persistMarketSelectedPlanACandidate} from './market-selected-plan-a-capture-store.js';
import {persistCommonMatchPlanBFromSharedCandidate} from './common-match-plan-b-capture-store.js';
import {persistShadowPlanCFromSharedCandidate} from './shadow-plan-c-capture-store.js';
import {advanceMarketSelectedPlanACheckpoint,readAcceptedMarketSelectedPlanADay} from './market-selected-plan-a-checkpoint-store.js';
import {advanceCommonMatchPlanBCheckpoint,readAcceptedCommonMatchPlanBDay} from './common-match-plan-b-checkpoint-store.js';
import {advanceShadowPlanCCheckpoint,readAcceptedShadowPlanCDay} from './shadow-plan-c-checkpoint-store.js';

function integrated(t,multiDay=false){
 const repoRoot=fs.mkdtempSync(path.join(os.tmpdir(),'abc-integrated-'));
 t.after(()=>fs.rmSync(repoRoot,{recursive:true,force:true}));
 const root=path.join(repoRoot,'checkpoints');fs.mkdirSync(root);
 const git=(...args)=>execFileSync('git',['-C',repoRoot,...args],{encoding:'utf8'}).trim();
 git('init','-q');git('config','user.name','Test');git('config','user.email','test@example.invalid');git('config','core.autocrlf','false');git('config','commit.gpgsign','false');
 fs.writeFileSync(path.join(repoRoot,'.gitignore'),'checkpoints/\n');
 const {publicKey,privateKey}=generateKeyPairSync('ed25519');
 const authority={authorityId:'synthetic-authority',keyId:'test-key',publicKeyPem:publicKey.export({type:'spki',format:'pem'}),expectedKeySha256:digest(publicKey.export({type:'spki',format:'der'}))};
 const expectedRepository='test/sandbox';
 const signed=(saved,commit,kind,observedAt)=>{const body={schema:'ai-matchlab.'+kind+'-time-evidence.v1',authorityId:authority.authorityId,keyId:authority.keyId,repository:expectedRepository,commit,repoPath:path.relative(repoRoot,saved.file).split(path.sep).join('/'),sha256:saved.sha256,observedAt};return {...body,signature:sign(null,Buffer.from(JSON.stringify(body)),privateKey).toString('base64')};};
 const anchorsByPlan={A:[],B:[],C:[]},journals={};
 const days=multiDay?['2026-12-07','2026-12-08']:['2026-12-07'];
 for(const day of days){
 const now=day+'T08:00:00Z',kickoffUtc=day+'T18:00:00Z',cid='cid_abc_integrated_'+day.replaceAll('-','');
 const fixture={canonicalId:cid,dayKey:day,kickoffUtc,status:'NS',leagueSlug:'eng.1',homeTeam:'Fixture Home',awayTeam:'Fixture Away'};
 const row=(market,pick)=>({canonicalMatchId:cid,market,pick,kickoffUtc,score:.8,modelProb:.8});
 const common=row('BTTS','yes'),over=row('OU25','over'),home=row('1X2','home');
 const audit={date:day,ok:true,fixtureUniverse:{count:1,hash:'test'},evaluationAccounting:{complete:true,inputGapFixtures:0}};
 const selections=day==='2026-12-07'?{A:[common],A2:[common,home],B:[common,over],B2:[common,over]}:{A:[common],A2:[common],B:[common],B2:[common]};
 const sources=Object.fromEntries(Object.entries(selections).map(([k,picks])=>[k,{plan:{date:day,ok:true,count:picks.length,picks,generatedAt:now},audit}]));
 const commit=time=>{git('add','.');execFileSync('git',['-C',repoRoot,'commit','-qm','synthetic evidence'],{env:{...process.env,GIT_AUTHOR_DATE:time,GIT_COMMITTER_DATE:time}});return git('rev-parse','HEAD');};
 const a=persistMarketSelectedPlanACandidate(path.join(repoRoot,'data'),buildMarketSelectedPlanAObservation({day,now,sources,fixtures:[fixture]}));
 const ah=commit(day+'T08:10:00Z');
 const b=persistCommonMatchPlanBFromSharedCandidate({root:path.join(repoRoot,'data'),sourceFile:a.file,sourceSha256:a.sha256});
 const bh=commit(day+'T08:20:00Z');
 const c=persistShadowPlanCFromSharedCandidate({root:path.join(repoRoot,'data'),sourceFile:a.file,sourceSha256:a.sha256});
 const ch=commit(day+'T08:30:00Z');
 const write=(rel,body)=>{const file=path.join(repoRoot,rel);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(body)+'\n');};
 write('data/canonical-fixtures/'+day+'/test.1.json',{dayKey:day,count:1,fixtures:[{...fixture,status:'FT',scoreHome:day==='2026-12-07'?1:0,scoreAway:day==='2026-12-07'?1:0}]});
 write('data/final-results/'+day+'/'+cid+'.json',{schema:'ai-matchlab.verified-final-result.v1',date:day,dayKey:day,matchId:cid,verifiedFinalTruth:true,homeScore:day==='2026-12-07'?1:0,awayScore:day==='2026-12-07'?1:0,generatedAt:day+'T21:00:00Z',kickoffUtc});
 const head=commit(day+'T22:00:00Z');
 const ar=signed(a,ah,'market-selected-plan-a',day+'T08:15:00.000Z');
 const br=signed(b,bh,'common-match-plan-b',day+'T08:25:00.000Z');
 const cr=signed(c,ch,'shadow-plan-c',day+'T08:35:00.000Z');
 for(const [key,advance,read,receipt] of [['A',advanceMarketSelectedPlanACheckpoint,readAcceptedMarketSelectedPlanADay,ar],['B',advanceCommonMatchPlanBCheckpoint,readAcceptedCommonMatchPlanBDay,br],['C',advanceShadowPlanCCheckpoint,readAcceptedShadowPlanCDay,cr]]){
  const saved=advance({root,repoRoot,day,head,expectedPreviousSignature:null});
  assert.equal(saved.status,'ACCEPTED_CANDIDATE');
  const expectedSignature=saved.checkpoint.checkpointSignature;
  anchorsByPlan[key].push({day,expectedSignature,receipts:[receipt],...(key==='A'?{}:{sharedReceipts:[ar]})});
  journals[key]=read({root,repoRoot,day,expectedSignature}).journal;
 }
 }
 const options={root,repoRoot,startDay:days[0],endDay:days.at(-1),authority,expectedRepository,anchorsByPlan};
 return {options,journals,git};
}
test('signed shared capture replays three distinct policies and canonical results end to end',t=>{
 const i=integrated(t),r=buildThreePlanResearchReport(i.options);
 assert.equal(r.status,'RESEARCH_ONLY');assert.equal(r.comparisonAvailable,true);
 assert.deepEqual(r.plans.map(p=>[p.summary.picks,p.summary.wins,p.summary.losses]),[[3,1,2],[1,1,0],[2,1,1]]);
 for(const [index,key] of ['A','B','C'].entries()){
  const p=r.plans[index],j=i.journals[key];
  assert.deepEqual(p.summary,j.summary);
  for(const market of ['OU25','BTTS','1X2']){
   const rows=j.picks.filter(x=>x.market===market);
   assert.equal(p.byMarket[market].picks,rows.length);
   assert.equal(p.byMarket[market].wins,rows.filter(x=>x.result==='WIN').length);
   assert.equal(p.byMarket[market].losses,rows.filter(x=>x.result==='LOSS').length);
  }
  assert(j.picks.every(x=>x.finalScore.scoreKey==='1-1'&&x.finalResultProvenance.verifiedFinalTruth===true));
 }
 assert.deepEqual(buildThreePlanResearchReport(i.options),r);
 assert.equal(r.publicationAuthorized,false);assert.equal(r.performanceCertified,false);
 assert.equal(i.git('status','--porcelain'),'');
});
test('missing C signature holds only C and disables comparison without inventing zeros',t=>{
 const i=integrated(t),o=i.options;
 const r=buildThreePlanResearchReport({...o,anchorsByPlan:{...o.anchorsByPlan,C:o.anchorsByPlan.C.map(a=>({...a,receipts:[]}))}});
 assert.equal(r.status,'HOLD');assert.equal(r.comparisonAvailable,false);
 assert.deepEqual(r.plans.map(p=>p.status),['RESEARCH_ONLY','RESEARCH_ONLY','HOLD']);
 assert.equal(r.plans[2].summary,null);assert.equal(r.plans[2].byMarket,null);
 assert.equal(r.plans[0].summary.wins,1);assert.equal(r.plans[1].summary.wins,1);
});

import {buildThreePlanResearchDataset} from './three-plan-research-report-dataset.js';
test('dataset binds every exported row to accepted chronology and canonical result, with deduplicated truth',t=>{
 const i=integrated(t),d=buildThreePlanResearchDataset(i.options);
 assert.equal(d.status,'RESEARCH_ONLY');assert.equal(d.publicationAuthorized,false);
 assert.deepEqual(d.plans.map(p=>p.picks.length),[3,1,2]);
 assert.equal(d.matchResults.length,1);
 for(const p of d.plans)for(const r of p.picks){
  assert.equal(r.terminalStatus,'FT');assert.equal(r.finalScore.scoreKey,'1-1');
  assert.equal(r.finalResultProvenance.verifiedFinalTruth,true);
  assert.match(r.timeEvidenceSignature,/^[a-f0-9]{64}$/);
 }
 assert.deepEqual(buildThreePlanResearchDataset(i.options),d);
 assert.equal(i.git('status','--porcelain'),'');
});
test('held plans export null picks, not an apparently empty successful day',t=>{
 const i=integrated(t),o=i.options;
 const d=buildThreePlanResearchDataset({...o,anchorsByPlan:{...o.anchorsByPlan,C:[]}});
 assert.equal(d.comparisonAvailable,false);assert.equal(d.plans[2].picks,null);assert.equal(d.plans[2].summary,null);
 assert.equal(d.plans[0].picks.length,3);assert.equal(d.plans[1].picks.length,1);
});

import {buildThreePlanResearchExport} from './three-plan-research-report-export.js';
function csvRows(bytes){
 // RFC4180 reader for the quoted cells emitted by the serializer.
 const rows=[];let row=[],cell='',quoted=false;
 const s=bytes.toString('utf8');
 for(let i=0;i<s.length;i++){
  const c=s[i];
  if(c==='"'){if(quoted&&s[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}
  else if(c===','&&!quoted){row.push(cell);cell='';}
  else if(c==='\r'&&!quoted&&s[i+1]==='\n'){row.push(cell);rows.push(row);row=[];cell='';i++;}
  else cell+=c;
 }
 assert.equal(quoted,false);const headers=rows.shift();
 return rows.map(r=>{assert.equal(r.length,headers.length);return Object.fromEntries(headers.map((h,i)=>[h,r[i]]));});
}
test('JSON CSV XLSX export exact pick and statistics parity from signed research dataset',async t=>{
 const i=integrated(t);
 const [json,csv,xlsx]=await Promise.all(['json','csv','xlsx'].map(f=>buildThreePlanResearchExport(i.options,f)));
 const d=JSON.parse(json.bytes.toString('utf8'));
 for(const e of [json,csv,xlsx]){assert.equal(e.datasetSignature,d.datasetSignature);assert.equal(e.publicationAuthorized,false);}
 const rows=csvRows(csv.bytes);
 const {default:ExcelJS}=await import('exceljs');const wb=new ExcelJS.Workbook();await wb.xlsx.load(xlsx.bytes);
 const readSheet=name=>{const sheet=wb.getWorksheet(name),keys=sheet.getRow(1).values.slice(1);return Array.from({length:sheet.rowCount-1},(_,i)=>Object.fromEntries(keys.map((k,j)=>[k,sheet.getRow(i+2).getCell(j+1).value??null])));};
 const normalize=v=>v==null?'':String(v);
 for(const [name,sections] of [['Metadata',['metadata']],['Statistics',['plan','statistics','dailyStatistics']],['Picks',['pick']],['Match Results',['matchResult']]]){
  const c=rows.filter(r=>sections.includes(r.section)),x=readSheet(name);assert.equal(c.length,x.length);
  for(let n=0;n<x.length;n++)for(const [k,v] of Object.entries(x[n]))assert.equal(c[n][k],normalize(v),name+':'+n+':'+k);
 }
 const picks=readSheet('Picks'),expected=d.plans.flatMap(p=>p.picks);
 assert.equal(picks.length,expected.length);
 for(let n=0;n<picks.length;n++)for(const [k,v] of Object.entries(expected[n]))assert.deepEqual(picks[n][k],v==null?null:typeof v==='object'?JSON.stringify(v):v);
 const stats=readSheet('Statistics').filter(r=>r.section==='statistics'&&r.scope==='ALL');
 assert.deepEqual(stats.map(r=>[r.pickCount,r.wins,r.losses,r.hitRate]),d.plans.map(p=>[p.summary.picks,p.summary.wins,p.summary.losses,p.summary.hitRate]));
 assert.equal(readSheet('Match Results').length,d.matchResults.length);
 assert.equal(i.git('status','--porcelain'),'');
});
test('all export formats preserve unavailable plans rather than reporting zero',async()=>{
 const options={startDay:'2026-12-07',endDay:'2026-12-07',anchorsByPlan:{}};
 const json=await buildThreePlanResearchExport(options,'json'),csv=await buildThreePlanResearchExport(options,'csv'),xlsx=await buildThreePlanResearchExport(options,'xlsx');
 const d=JSON.parse(json.bytes);assert(d.plans.every(p=>p.picks===null&&p.summary===null));
 assert(csvRows(csv.bytes).filter(r=>r.section==='statistics').every(r=>r.status==='NOT_AVAILABLE'&&r.pickCount===''));
 const {default:ExcelJS}=await import('exceljs');const wb=new ExcelJS.Workbook();await wb.xlsx.load(xlsx.bytes);
 assert.equal(wb.getWorksheet('Picks').rowCount,1);
 assert.equal(wb.getWorksheet('Statistics').getRow(3).getCell(7).value,null);
 await assert.rejects(buildThreePlanResearchExport(options,'pdf'),/abc_export_format_invalid/);
});

import express from 'express';
import {createThreePlanResearchHandler,loadThreePlanResearchApiConfig} from '../api/three-plan-research.js';
async function apiServer(t,config,enabled=true){
 const app=express();
 app.get('/ops/three-plan-research',createThreePlanResearchHandler({enabled:()=>enabled,authorize:(req,res)=>{if(req.get('x-cron-secret')==='test-secret')return true;res.status(401).json({ok:false});return false;},loadConfig:()=>config}));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const url='http://127.0.0.1:'+server.address().port+'/ops/three-plan-research';
 return (query='',auth=true)=>fetch(url+query,{headers:auth?{'x-cron-secret':'test-secret'}:{}});
}
test('authenticated API serves exact research dataset with no publication authority',async t=>{
 const i=integrated(t),get=await apiServer(t,i.options);
 const q='?from=2026-12-07&to=2026-12-07';
 assert.equal((await get(q,false)).status,401);
 const r=await get(q);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
 const d=await r.json();assert.equal(d.datasetSignature,buildThreePlanResearchDataset(i.options).datasetSignature);
 assert.equal(r.headers.get('x-aiml-dataset-sha256'),d.datasetSignature);assert.equal(r.headers.get('x-aiml-publication-authorized'),'false');
 for(const bad of ['&root=/tmp','&format=pdf','&from=2026-12-07','&authority=x'])assert.equal((await get(q+bad)).status,400);
 const csv=await get(q+'&format=csv');assert.equal(csv.status,200);assert.match(csv.headers.get('content-disposition'),/\.csv/);assert.equal(csv.headers.get('x-aiml-dataset-sha256'),d.datasetSignature);await csv.arrayBuffer();
 const disabled=await apiServer(t,i.options,false);assert.equal((await disabled(q)).status,404);
});
test('operator config requires exact bytes pin and rejects mutated input',t=>{
 const i=integrated(t),file=path.join(i.options.repoRoot,'config.json');
 const bytes=Buffer.from(JSON.stringify({...i.options,schema:'ai-matchlab.three-plan-research-api-config.v1',expectedRepository:'pierros1402/Ai-MatchLab-ultra-ui-new'}));
 fs.writeFileSync(file,bytes);
 const env={AIML_THREE_PLAN_RESEARCH_CONFIG_FILE:file,AIML_THREE_PLAN_RESEARCH_CONFIG_SHA256:digest(bytes)};
 assert.equal(loadThreePlanResearchApiConfig(env).repoRoot,i.options.repoRoot);
 fs.appendFileSync(file,' ');assert.throws(()=>loadThreePlanResearchApiConfig(env),/pin_mismatch/);
 assert.throws(()=>loadThreePlanResearchApiConfig({}),/config_required/);
});

import {projectThreePlanResearchPreview,readAdmittedResearchPreview,createThreePlanResearchPreviewHandler} from '../api/three-plan-research-preview.js';
import {signature} from './unified-shadow.js';
test('browser projection preserves exact results and strips internal evidence fields',t=>{
 const i=integrated(t),d=buildThreePlanResearchDataset(i.options),p=projectThreePlanResearchPreview(d);
 assert.equal(p.sourceDatasetSignature,d.datasetSignature);assert.equal(p.publicationAuthorized,false);
 assert.deepEqual(p.plans.map(x=>x.summary),d.plans.map(x=>x.summary));
 assert.deepEqual(p.plans.map(x=>x.picks.length),[3,1,2]);
 assert(p.plans.flatMap(x=>x.picks).every(r=>r.finalScore==='1-1'&&!('truthSourceSignature' in r)&&!('finalResultProvenance' in r)));
 const {datasetSignature,...body}=structuredClone(d);body.plans[0].summary.wins=99;
 assert.throws(()=>projectThreePlanResearchPreview({...body,datasetSignature:signature(body)}),/statistics_mismatch/);
 const file=path.join(i.options.repoRoot,'preview.json'),bytes=Buffer.from(JSON.stringify(d));
 fs.writeFileSync(file,bytes);
 const env={AIML_THREE_PLAN_PREVIEW_FILE:file,AIML_THREE_PLAN_PREVIEW_SHA256:digest(bytes)};
 assert.deepEqual(readAdmittedResearchPreview(env),p);
 fs.appendFileSync(file,' ');assert.throws(()=>readAdmittedResearchPreview(env),/pin_mismatch/);
});
test('public research preview is default off and serves only exact admitted range',async t=>{
 const i=integrated(t),p=projectThreePlanResearchPreview(buildThreePlanResearchDataset(i.options));
 let enabled=false;
 const app=express();app.get('/preview',createThreePlanResearchPreviewHandler({enabled:()=>enabled,read:()=>p}));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const url='http://127.0.0.1:'+server.address().port+'/preview';
 const q='?from=2026-12-07&to=2026-12-07';
 assert.equal((await fetch(url+q)).status,404);enabled=true;
 const r=await fetch(url+q);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.deepEqual(await r.json(),p);
 assert.equal((await fetch(url+q+'&root=/tmp')).status,400);
 assert.equal((await fetch(url+'?from=2026-12-07&to=2026-12-08')).status,404);
});

import vm from 'node:vm';
test('browser renderer displays three plans and statistics after picks, escaped and research-only',t=>{
 const i=integrated(t),preview=projectThreePlanResearchPreview(buildThreePlanResearchDataset(i.options));
 const source=fs.readFileSync(new URL('../../assets/js/ui/value-picks.js',import.meta.url),'utf8');
 const start=source.indexOf('  function renderThreePlanResearchPreview('),end=source.indexOf('  function renderPlanComparison(',start);
 const bodyEl={innerHTML:''},headWrapEl={innerHTML:''};
 const render=vm.runInNewContext(source.slice(start,end)+'\nrenderThreePlanResearchPreview',{bodyEl,headWrapEl,esc:x=>String(x).replaceAll('<','&lt;'),hitRateLabel:x=>x==null?'—':(100*x).toFixed(1)+'%',hideAnalyzingIfHasPicks(){},window:{},root:{}});
 preview.plans[0].picks[0].pick='<unsafe>';
 render(preview);
 assert.match(headWrapEl.innerHTML,/Value A\/B\/C/);
 assert.equal((bodyEl.innerHTML.match(/class="value-plan-card"/g)||[]).length,3);
 assert.match(bodyEl.innerHTML,/&lt;unsafe>/);assert.doesNotMatch(bodyEl.innerHTML,/<unsafe>/);
 assert.ok(bodyEl.innerHTML.indexOf('value-plan-rows')<bodyEl.innerHTML.indexOf('1W-2L'));
 assert.match(bodyEl.innerHTML,/1W-0L/);assert.match(bodyEl.innerHTML,/1W-1L/);
});
test('browser adapter defaults off, rejects wrong date and never requests operator credentials',async t=>{
 const i=integrated(t),p=projectThreePlanResearchPreview(buildThreePlanResearchDataset(i.options));
 const source=fs.readFileSync(new URL('../../assets/js/live/value-adapter.js',import.meta.url),'utf8');
 const start=source.indexOf('  async function fetchThreePlanResearchPreview('),end=source.indexOf('  function comparisonRows(',start);
 const window={AIML_LIVE_CFG:{}},calls=[];
 const get=vm.runInNewContext(source.slice(start,end)+'\nfetchThreePlanResearchPreview',{window,BASE:'https://example.invalid',rawFetchWithTimeout:async url=>{calls.push(url);return {ok:true,json:async()=>p};}});
 assert.equal(await get('2026-12-07'),null);assert.equal(calls.length,0);
 window.AIML_LIVE_CFG.threePlanResearchPreviewEnabled=true;
 assert.equal(await get('2026-12-07'),p);assert.equal(calls[0],'https://example.invalid/three-plan-research-preview?from=2026-12-07&to=2026-12-07');
 assert.equal(await get('2026-12-08'),null);
});

test('display names use bound canonical truth and scores use original immutable capture',t=>{
 const i=integrated(t),d=buildThreePlanResearchDataset(i.options),p=projectThreePlanResearchPreview(d);
 for(const [index,plan] of p.plans.entries())for(const row of plan.picks){
  assert.equal(row.homeTeam,'Fixture Home');assert.equal(row.awayTeam,'Fixture Away');assert.equal(row.leagueSlug,'eng.1');
  assert.equal(row.modelScoreKind,index===0?'SINGLE_SOURCE':'SEPARATE_SOURCE_SCORES');
  assert(row.modelScores.every(s=>s===.8));
  assert.equal(row.modelScores.length,index===0?1:index===1?4:row.market==='BTTS'?4:2);
 }
 assert.equal(i.git('status','--porcelain'),'');
});

import {createThreePlanResearchDownloadHandler} from '../api/three-plan-research-preview.js';
test('public download requires separate opt-in and exact displayed dataset signature',async t=>{
 const i=integrated(t),d=buildThreePlanResearchDataset(i.options);
 let enabled=false;
 const app=express();app.get('/download',createThreePlanResearchDownloadHandler({enabled:()=>enabled,read:()=>d}));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const url='http://127.0.0.1:'+server.address().port+'/download?from=2026-12-07&to=2026-12-07&format=';
 const sig='&datasetSignature='+d.datasetSignature;
 assert.equal((await fetch(url+'json'+sig)).status,404);enabled=true;
 assert.equal((await fetch(url+'json')).status,400);
 assert.equal((await fetch(url+'json&datasetSignature='+'0'.repeat(64))).status,409);
 assert.equal((await fetch(url+'json'+sig+'&root=/tmp')).status,400);
 for(const format of ['json','csv','xlsx']){
  const r=await fetch(url+format+sig);assert.equal(r.status,200);
  assert.equal(r.headers.get('x-aiml-dataset-sha256'),d.datasetSignature);
  assert.equal(r.headers.get('x-aiml-publication-authorized'),'false');
  assert.match(r.headers.get('content-disposition'),new RegExp('\\.'+format));
  if(format==='json')assert.deepEqual(await r.json(),projectThreePlanPublicDownload(d));else assert((await r.arrayBuffer()).byteLength>0);
 }
});

test('two signed days with unequal samples preserve pooled and daily per-market totals in every format',async t=>{
 const i=integrated(t,true),d=buildThreePlanResearchDataset(i.options);
 assert.equal(d.status,'RESEARCH_ONLY');
 assert.deepEqual(d.plans.map(p=>[p.summary.picks,p.summary.wins,p.summary.losses,p.summary.hitRate]),[[4,1,3,.25],[2,1,1,.5],[3,1,2,1/3]]);
 assert.deepEqual(d.plans[0].daily.map(x=>[x.date,x.summary.picks,x.summary.hitRate]),[['2026-12-07',3,1/3],['2026-12-08',1,0]]);
 assert.notEqual(d.plans[0].summary.hitRate,(d.plans[0].daily[0].summary.hitRate+d.plans[0].daily[1].summary.hitRate)/2);
 const csv=csvRows((await buildThreePlanResearchExport(i.options,'csv')).bytes);
 const daily=csv.filter(r=>r.section==='dailyStatistics');
 assert.equal(daily.length,24);
 const {default:ExcelJS}=await import('exceljs');const wb=new ExcelJS.Workbook();await wb.xlsx.load((await buildThreePlanResearchExport(i.options,'xlsx')).bytes);
 const sh=wb.getWorksheet('Statistics'),keys=sh.getRow(1).values.slice(1),rows=[];
 sh.eachRow((row,n)=>{if(n>1&&row.getCell(1).value==='dailyStatistics')rows.push(Object.fromEntries(keys.map((k,j)=>[k,row.getCell(j+1).value??null])));});
 assert.equal(rows.length,daily.length);
 for(let n=0;n<rows.length;n++)for(const [k,v] of Object.entries(rows[n]))assert.equal(daily[n][k],v==null?'':String(v));
 const json=JSON.parse((await buildThreePlanResearchExport(i.options,'json')).bytes);
 assert.deepEqual(json,d);
 assert.equal(i.git('status','--porcelain'),'');
});

test('range preview validates all daily market statistics and binds browser request to exact interval',async t=>{
 const i=integrated(t,true),d=buildThreePlanResearchDataset(i.options),p=projectThreePlanResearchPreview(d);
 assert.deepEqual(p.plans.map(x=>x.daily),d.plans.map(x=>x.daily));
 const {datasetSignature,...body}=structuredClone(d);body.plans[0].daily[0].byMarket.BTTS.wins=99;
 assert.throws(()=>projectThreePlanResearchPreview({...body,datasetSignature:signature(body)}),/statistics_mismatch/);
 const source=fs.readFileSync(new URL('../../assets/js/live/value-adapter.js',import.meta.url),'utf8');
 const start=source.indexOf('  async function fetchThreePlanResearchPreview('),end=source.indexOf('  function comparisonRows(',start);
 const calls=[],window={AIML_LIVE_CFG:{threePlanResearchPreviewEnabled:true}};
 const get=vm.runInNewContext(source.slice(start,end)+'\nfetchThreePlanResearchPreview',{window,BASE:'https://example.invalid',rawFetchWithTimeout:async url=>{calls.push(url);return {ok:true,json:async()=>p};}});
 assert.equal(await get('2026-12-07','2026-12-08'),p);
 assert.equal(calls[0],'https://example.invalid/three-plan-research-preview?from=2026-12-07&to=2026-12-08');
 assert.equal(await get('2026-12-08','2026-12-07'),null);
 assert.equal(await get('2026-02-30','2026-12-08'),null);
 assert.equal(await get('2026-12-07','2026-12-09'),null);
 assert.equal(calls.length,2);
});

import {readAdmittedResearchDataset,readAdmittedResearchCatalog} from '../api/three-plan-research-preview.js';
test('operator-pinned catalog admits exact multiple intervals and rejects ambiguous or changed evidence',t=>{
 const i=integrated(t,true),period=buildThreePlanResearchDataset(i.options);
 const single=buildThreePlanResearchDataset({...i.options,endDay:i.options.startDay,anchorsByPlan:Object.fromEntries(Object.entries(i.options.anchorsByPlan).map(([k,v])=>[k,v.slice(0,1)]))});
 const save=(file,d)=>{const bytes=Buffer.from(JSON.stringify(d));fs.writeFileSync(file,bytes);return {from:d.startDay,to:d.endDay,file,sha256:digest(bytes),datasetSignature:d.datasetSignature};};
 const one=save(path.join(i.options.repoRoot,'one.json'),single),two=save(path.join(i.options.repoRoot,'two.json'),period);
 const catalogFile=path.join(i.options.repoRoot,'catalog.json');
 const config=entries=>{const bytes=Buffer.from(JSON.stringify({schema:'ai-matchlab.three-plan-research-catalog.v1',entries}));fs.writeFileSync(catalogFile,bytes);return {AIML_THREE_PLAN_PREVIEW_CATALOG_FILE:catalogFile,AIML_THREE_PLAN_PREVIEW_CATALOG_SHA256:digest(bytes),AIML_THREE_PLAN_PREVIEW_FILE:one.file,AIML_THREE_PLAN_PREVIEW_SHA256:one.sha256};};
 const env=config([one,two]);
 assert.equal(readAdmittedResearchCatalog(env).size,2);
 assert.deepEqual(readAdmittedResearchDataset(env,one.from,one.to),single);
 assert.deepEqual(readAdmittedResearchDataset(env,two.from,two.to),period);
 assert.equal(readAdmittedResearchDataset(env,'2026-12-08','2026-12-08'),null);
 assert.throws(()=>readAdmittedResearchDataset(env,'2026-02-30','2026-12-08'),/range_required/);
 assert.throws(()=>readAdmittedResearchCatalog(config([one,one])),/duplicate_range/);
 assert.throws(()=>readAdmittedResearchDataset(config([{...one,datasetSignature:two.datasetSignature}]),one.from,one.to),/binding_mismatch/);
 assert.throws(()=>readAdmittedResearchDataset(config([{...one,file:two.file,sha256:two.sha256,datasetSignature:two.datasetSignature}]),one.from,one.to),/binding_mismatch/);
 const pinned=config([one,two]);fs.appendFileSync(two.file,' ');
 assert.throws(()=>readAdmittedResearchDataset(pinned,two.from,two.to),/pin_mismatch/);
 fs.appendFileSync(catalogFile,' ');
 assert.throws(()=>readAdmittedResearchDataset(pinned,one.from,one.to),/pin_mismatch/);
});
test('preview and download route select identical exact catalog range without stale signature substitution',async t=>{
 const i=integrated(t,true),d=buildThreePlanResearchDataset(i.options);
 const calls=[],read=(from,to)=>{calls.push([from,to]);return from===d.startDay&&to===d.endDay?d:null;};
 const app=express();
 app.get('/preview',createThreePlanResearchPreviewHandler({enabled:()=>true,read:(from,to)=>{const x=read(from,to);return x?projectThreePlanResearchPreview(x):null;}}));
 app.get('/download',createThreePlanResearchDownloadHandler({enabled:()=>true,read}));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port;
 const q='?from='+d.startDay+'&to='+d.endDay;
 const r=await fetch(base+'/preview'+q);assert.equal(r.status,200);const p=await r.json();
 const x=await fetch(base+'/download'+q+'&format=json&datasetSignature='+p.sourceDatasetSignature);
 assert.equal(x.status,200);assert.deepEqual(await x.json(),projectThreePlanPublicDownload(d));
 assert.deepEqual(calls,[[d.startDay,d.endDay],[d.startDay,d.endDay]]);
 assert.equal((await fetch(base+'/preview?from=2026-12-08&to=2026-12-08')).status,404);
 assert.equal((await fetch(base+'/download?from=2026-12-08&to=2026-12-08&format=json&datasetSignature='+d.datasetSignature)).status,404);
});

import {composeAdmittedResearchDays} from '../api/three-plan-research-preview.js';
import {serializeThreePlanResearchDataset} from './three-plan-research-report-export.js';
test('daily composition is deterministic, pooled, provenance-bound and never fills missing days',async t=>{
 const i=integrated(t,true),direct=buildThreePlanResearchDataset(i.options);
 const days=['2026-12-07','2026-12-08'].map(day=>buildThreePlanResearchDataset({...i.options,startDay:day,endDay:day,anchorsByPlan:Object.fromEntries(Object.entries(i.options.anchorsByPlan).map(([k,v])=>[k,v.filter(a=>a.day===day)]))}));
 const d=composeAdmittedResearchDays(days,days[0].startDay,days[1].endDay);
 assert.deepEqual(d.plans.map(p=>p.summary),direct.plans.map(p=>p.summary));
 assert.deepEqual(d.plans.map(p=>p.byMarket),direct.plans.map(p=>p.byMarket));
 assert.deepEqual(d.plans.map(p=>p.picks),direct.plans.map(p=>p.picks));
 assert.deepEqual(d.plans.map(p=>p.daily),direct.plans.map(p=>p.daily));
 assert.deepEqual(d,composeAdmittedResearchDays(days,d.startDay,d.endDay));
 assert.equal(d.publicationAuthorized,false);assert.equal(d.performanceCertified,false);
 assert.deepEqual(d.composition.sources.map(x=>x.datasetSignature),days.map(x=>x.datasetSignature));
 assert.throws(()=>composeAdmittedResearchDays(days.slice(0,1),d.startDay,d.endDay),/range_invalid/);
 assert.throws(()=>composeAdmittedResearchDays([...days].reverse(),d.startDay,d.endDay),/day_mismatch/);
 const entries=days.map((day,n)=>{const file=path.join(i.options.repoRoot,'composition-day-'+n+'.json'),bytes=Buffer.from(JSON.stringify(day));fs.writeFileSync(file,bytes);return {from:day.startDay,to:day.endDay,file,sha256:digest(bytes),datasetSignature:day.datasetSignature};});
 const file=path.join(i.options.repoRoot,'composition-catalog.json'),bytes=Buffer.from(JSON.stringify({schema:'ai-matchlab.three-plan-research-catalog.v1',entries}));fs.writeFileSync(file,bytes);
 const env={AIML_THREE_PLAN_PREVIEW_CATALOG_FILE:file,AIML_THREE_PLAN_PREVIEW_CATALOG_SHA256:digest(bytes)};
 assert.equal(readAdmittedResearchDataset(env,d.startDay,d.endDay),null);
 env.AIML_THREE_PLAN_PREVIEW_COMPOSITION_ENABLED='1';
 assert.deepEqual(readAdmittedResearchDataset(env,d.startDay,d.endDay),d);
 assert.equal(readAdmittedResearchDataset(env,d.startDay,'2026-12-09'),null);
 const csv=csvRows((await serializeThreePlanResearchDataset(d,'csv')).bytes);
 assert.equal(csv.find(r=>r.section==='metadata'&&r.key==='composition').value,JSON.stringify(d.composition));
 const {default:ExcelJS}=await import('exceljs');const wb=new ExcelJS.Workbook();await wb.xlsx.load((await serializeThreePlanResearchDataset(d,'xlsx')).bytes);
 const sheet=wb.getWorksheet('Metadata');let material;
 sheet.eachRow((row,n)=>{if(n>1&&row.getCell(2).value==='composition')material=row.getCell(3).value;});
 assert.equal(material,JSON.stringify(d.composition));
 fs.appendFileSync(entries[1].file,' ');
 assert.throws(()=>readAdmittedResearchDataset(env,d.startDay,d.endDay),/pin_mismatch/);
});

import {assessThreePlanCommonTruth} from './three-plan-research-report-dataset.js';
test('common truth requires exact head and source binding for every day even without picks',t=>{
 const i=integrated(t),d=buildThreePlanResearchDataset(i.options);
 assert.deepEqual(d.commonTruth,{status:'COMMON_TRUTH',reason:null});
 assert.equal(d.comparisonAvailable,true);
 assert.equal(projectThreePlanResearchPreview(d).comparisonAvailable,true);
 const zero=structuredClone(d.plans);
 zero[2].picks=[];
 assert.equal(assessThreePlanCommonTruth(zero).status,'COMMON_TRUTH');
 zero[2].daily[0].truthHead='a'.repeat(40);
 assert.deepEqual(assessThreePlanCommonTruth(zero),{status:'HOLD',reason:'truth_binding_conflict'});
 const {datasetSignature,...body}=structuredClone(d);
 body.plans[2].daily[0].truthHead='a'.repeat(40);
 assert.throws(()=>projectThreePlanResearchPreview({...body,datasetSignature:signature(body)}),/status_mismatch/);
 body.commonTruth=assessThreePlanCommonTruth(body.plans);body.status='HOLD';body.comparisonAvailable=false;
 const p=projectThreePlanResearchPreview({...body,datasetSignature:signature(body)});
 assert.equal(p.comparisonAvailable,false);assert.equal(p.status,'HOLD');
 assert.equal(p.plans[2].summary.picks,2);
 body.plans[2].daily[0].truthSourceSignature='b'.repeat(64);
 assert.throws(()=>projectThreePlanResearchPreview({...body,datasetSignature:signature(body)}),/truth_row_mismatch/);
});

import {buildThreePlanResearchCatalogCandidate,materializeThreePlanResearchCatalogCandidate} from './three-plan-research-report-catalog-producer.js';
test('offline producer replays signed days before materializing an immutable catalog candidate',t=>{
 const i=integrated(t,true),root=path.join(fs.realpathSync(i.options.repoRoot),'catalog-output');
 const options={config:i.options,from:i.options.startDay,to:i.options.endDay,outputRoot:root};
 const a=buildThreePlanResearchCatalogCandidate(options),b=buildThreePlanResearchCatalogCandidate(options);
 assert.equal(a.status,'RESEARCH_CANDIDATE');assert.deepEqual(a,b);assert.equal(fs.existsSync(root),false);
 const held=materializeThreePlanResearchCatalogCandidate({...options,config:{...i.options,anchorsByPlan:{...i.options.anchorsByPlan,C:[]}}});
 assert.equal(held.status,'HOLD');assert.equal(held.days.length,0);assert.equal(held.catalog,null);assert.equal(fs.existsSync(root),false);
 const saved=materializeThreePlanResearchCatalogCandidate(options);
 assert.equal(saved.status,'RESEARCH_CANDIDATE_MATERIALIZED');assert.equal(saved.publicationAuthorized,false);assert.equal(saved.days.length,2);
 const env={AIML_THREE_PLAN_PREVIEW_CATALOG_FILE:saved.catalog.file,AIML_THREE_PLAN_PREVIEW_CATALOG_SHA256:saved.catalog.sha256,AIML_THREE_PLAN_PREVIEW_COMPOSITION_ENABLED:'1'};
 const d=readAdmittedResearchDataset(env,options.from,options.to);
 assert.deepEqual(d.plans.map(p=>p.summary),buildThreePlanResearchDataset(i.options).plans.map(p=>p.summary));
 assert.throws(()=>materializeThreePlanResearchCatalogCandidate(options),/EEXIST/);
 assert.equal(digest(fs.readFileSync(saved.catalog.file)),saved.catalog.sha256);
});

import {runThreePlanResearchCatalog} from '../jobs/build-three-plan-research-catalog.mjs';
test('operator CLI defaults off, checks without writes and requires separate materialization authority',t=>{
 const i=integrated(t),base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'abc-cli-output-')));
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const args=['check',i.options.startDay,i.options.endDay],loadConfig=()=>i.options;
 const file=path.join(base,'trust.json');
 const admission={schema:'ai-matchlab.three-plan-trust-admission.v1',repository:i.options.expectedRepository,authorityId:i.options.authority.authorityId,keyId:i.options.authority.keyId,publicKeySha256:i.options.authority.expectedKeySha256,purpose:'RESEARCH_RECEIPT_VERIFICATION',custodyEvidenceSha256:'a'.repeat(64)};
 const bytes=Buffer.from(JSON.stringify(admission));fs.writeFileSync(file,bytes);
 const env={AIML_THREE_PLAN_CATALOG_OUTPUT_BASE:base,AIML_THREE_PLAN_TRUST_ADMISSION_FILE:file,AIML_THREE_PLAN_TRUST_ADMISSION_SHA256:digest(bytes)};
 assert.equal(runThreePlanResearchCatalog({args,env,loadConfig:()=>{throw Error('must not read');}}).status,'DISABLED');
 env.AIML_THREE_PLAN_CATALOG_PRODUCER_ENABLED='1';
 const check=runThreePlanResearchCatalog({args,env,loadConfig});
 assert.equal(check.status,'RESEARCH_CANDIDATE');assert.deepEqual(fs.readdirSync(base),['trust.json']);
 assert.throws(()=>runThreePlanResearchCatalog({args:['materialize',...args.slice(1)],env,loadConfig}),/write_not_authorized/);
 assert.throws(()=>runThreePlanResearchCatalog({args,env:{...env,AIML_THREE_PLAN_CATALOG_OUTPUT_BASE:i.options.repoRoot},loadConfig}),/output_overlap/);
 assert.throws(()=>runThreePlanResearchCatalog({args:['check','../../escape',args[2]],env,loadConfig}),/range_invalid/);
 env.AIML_THREE_PLAN_CATALOG_MATERIALIZE_ENABLED='1';
 const saved=runThreePlanResearchCatalog({args:['materialize',...args.slice(1)],env,loadConfig});
 assert.equal(saved.status,'RESEARCH_CANDIDATE_MATERIALIZED');
 assert.deepEqual(saved.catalog,check.catalog);
 assert.equal(i.git('status','--porcelain'),'');
 assert.throws(()=>runThreePlanResearchCatalog({args:['materialize',...args.slice(1)],env,loadConfig}),/EEXIST/);
});

import {verifyThreePlanResearchTrustAdmission} from './three-plan-research-report-trust.js';
test('operator trust pin is separate from signed receipt configuration and cannot assert independent custody',t=>{
 const i=integrated(t),file=path.join(i.options.repoRoot,'trust-admission.json');
 const body={schema:'ai-matchlab.three-plan-trust-admission.v1',repository:i.options.expectedRepository,authorityId:i.options.authority.authorityId,keyId:i.options.authority.keyId,publicKeySha256:i.options.authority.expectedKeySha256,purpose:'RESEARCH_RECEIPT_VERIFICATION',custodyEvidenceSha256:'a'.repeat(64)};
 const pin=x=>{const bytes=Buffer.from(JSON.stringify(x));fs.writeFileSync(file,bytes);return {AIML_THREE_PLAN_TRUST_ADMISSION_FILE:file,AIML_THREE_PLAN_TRUST_ADMISSION_SHA256:digest(bytes)};};
 const env=pin(body),r=verifyThreePlanResearchTrustAdmission(i.options,env);
 assert.equal(r.status,'OPERATOR_PIN_MATCHED');assert.equal(r.independentTrustedTimestamp,false);assert.equal(r.publicationAuthorized,false);
 assert.throws(()=>verifyThreePlanResearchTrustAdmission(i.options,{}),/admission_required/);
 assert.throws(()=>verifyThreePlanResearchTrustAdmission(i.options,{...env,AIML_THREE_PLAN_RESEARCH_CONFIG_FILE:file}),/not_separate/);
 assert.throws(()=>verifyThreePlanResearchTrustAdmission(i.options,pin({...body,repository:'other/repo'})),/binding_mismatch/);
 assert.throws(()=>verifyThreePlanResearchTrustAdmission(i.options,pin({...body,independentTrustedTimestamp:true})),/binding_mismatch/);
 const pinned=pin(body);fs.appendFileSync(file,' ');
 assert.throws(()=>verifyThreePlanResearchTrustAdmission(i.options,pinned),/pin_mismatch/);
});

import {materializeThreePlanResearchCatalogGeneration} from './three-plan-research-report-catalog-producer.js';
test('scheduled generations are idempotent and reject corrupt prior evidence without replacement',t=>{
 const i=integrated(t,true),base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'abc-scheduled-')));
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const options={config:i.options,from:i.options.startDay,to:i.options.endDay,base};
 const first=materializeThreePlanResearchCatalogGeneration(options);
 assert.equal(first.status,'RESEARCH_CANDIDATE_MATERIALIZED');
 const second=materializeThreePlanResearchCatalogGeneration(options);
 assert.equal(second.status,'UNCHANGED');assert.equal(second.generation,first.generation);assert.deepEqual(second.catalog,first.catalog);
 assert.equal(fs.readdirSync(base).length,1);
 const held=materializeThreePlanResearchCatalogGeneration({...options,config:{...i.options,anchorsByPlan:{...i.options.anchorsByPlan,C:[]}}});
 assert.equal(held.status,'HOLD');assert.equal(fs.readdirSync(base).length,1);
 fs.appendFileSync(first.days[0].file,' ');
 const corrupt=fs.readFileSync(first.days[0].file);
 assert.throws(()=>materializeThreePlanResearchCatalogGeneration(options),/generation_readback_mismatch/);
 assert.deepEqual(fs.readFileSync(first.days[0].file),corrupt);
 assert.equal(i.git('status','--porcelain'),'');
});
test('scheduled CLI needs its own opt-in before reading configuration',()=>{
 const env={AIML_THREE_PLAN_CATALOG_PRODUCER_ENABLED:'1',AIML_THREE_PLAN_CATALOG_MATERIALIZE_ENABLED:'1'};
 assert.equal(runThreePlanResearchCatalog({args:['scheduled','2026-12-07','2026-12-08'],env,loadConfig:()=>{throw Error('must not read');}}).status,'DISABLED');
});

import {athensResearchDay,runThreePlanResearchCatalogDaily} from '../jobs/run-three-plan-research-catalog-daily.mjs';
test('daily runner pins Athens completed-day interval, including summer and winter midnight',()=>{
 assert.equal(athensResearchDay('2026-07-07T21:00:00Z'),'2026-07-08');
 assert.equal(athensResearchDay('2026-12-07T21:59:59Z'),'2026-12-07');
 assert.equal(athensResearchDay('2026-12-07T22:00:00Z'),'2026-12-08');
 const env={AIML_THREE_PLAN_CATALOG_DAILY_ENABLED:'1',AIML_THREE_PLAN_CATALOG_PRODUCER_ENABLED:'1',AIML_THREE_PLAN_CATALOG_MATERIALIZE_ENABLED:'1',AIML_THREE_PLAN_CATALOG_SCHEDULED_ENABLED:'1',AIML_THREE_PLAN_CATALOG_START_DAY:'2026-12-07'};
 const calls=[],clock=()=>new Date('2026-12-08T22:00:00Z');
 const run=options=>{calls.push(options.args);return {status:'UNCHANGED',publicationAuthorized:false};};
 assert.equal(runThreePlanResearchCatalogDaily({env:{},run:()=>{throw Error('must not run');}}).status,'DISABLED');
 assert.equal(runThreePlanResearchCatalogDaily({env:{...env,AIML_THREE_PLAN_CATALOG_SCHEDULED_ENABLED:'0'},clock,run}).status,'HOLD');
 assert.equal(runThreePlanResearchCatalogDaily({env:{...env,AIML_THREE_PLAN_CATALOG_START_DAY:'2026-12-09'},clock,run}).status,'NOT_DUE');
 assert.equal(runThreePlanResearchCatalogDaily({env:{...env,AIML_THREE_PLAN_CATALOG_START_DAY:'2025-01-01'},clock,run}).reason,'daily_range_limit_reached');
 assert.equal(calls.length,0);
 const r=runThreePlanResearchCatalogDaily({env,clock,run});
 assert.deepEqual(calls,[['scheduled','2026-12-07','2026-12-08']]);
 assert.equal(r.operationalDay,'2026-12-09');assert.equal(r.status,'UNCHANGED');
 assert.equal(runThreePlanResearchCatalogDaily({env,clock,run:()=>({status:'HOLD',publicationAuthorized:false})}).status,'HOLD');
 assert.equal(runThreePlanResearchCatalogDaily({env,clock,run:()=>({status:'UNCHANGED',publicationAuthorized:true})}).reason,'daily_result_invalid');
});

test('research refresh revokes stale preview on failed admission without breaking legacy preservation',async()=>{
 const source=fs.readFileSync(new URL('../../assets/js/live/value-adapter.js',import.meta.url),'utf8');
 const start=source.indexOf('  async function refreshOnce('),end=source.indexOf('  // Only the Engine can settle',start);
 const day='2026-12-07',window={AIML_LIVE_CFG:{threePlanResearchPreviewEnabled:true},__AIML_LAST_VALUE:{date:day,threePlanResearchPreview:{}}},events=[];
 const refresh=vm.runInNewContext('let refreshGeneration=0;'+source.slice(start,end)+'\nrefreshOnce',{window,validDay:()=>true,fetchValueComparison:async()=>null,fetchThreePlanResearchPreview:async()=>null,fetchThreePlanProspectivePreview:async()=>null,emitValuePayload:p=>events.push(p),unavailableComparisonPayload:(date,error)=>({date,error})});
 await refresh(day,{preserveOnError:true});assert.equal(events.length,1);assert.equal(events[0].threePlanResearchPreview,undefined);
 window.__AIML_LAST_VALUE={date:day};await refresh(day,{preserveOnError:true});assert.equal(events.length,1);
});
test('research download links bind range and signature and reject unsafe base scheme',t=>{
 const i=integrated(t),preview=projectThreePlanResearchPreview(buildThreePlanResearchDataset(i.options));
 const source=fs.readFileSync(new URL('../../assets/js/ui/value-picks.js',import.meta.url),'utf8');
 const start=source.indexOf('  function renderThreePlanResearchPreview('),end=source.indexOf('  function renderPlanComparison(',start);
 const bodyEl={innerHTML:''},headWrapEl={innerHTML:''},window={AIML_LIVE_CFG:{fixturesBase:'https://example.invalid/',threePlanResearchDownloadEnabled:true}};
 const render=vm.runInNewContext(source.slice(start,end)+'\nrenderThreePlanResearchPreview',{bodyEl,headWrapEl,window,esc:String,hitRateLabel:String,hideAnalyzingIfHasPicks(){},root:{}});
 render(preview);assert.equal((bodyEl.innerHTML.match(/https:\/\/example\.invalid\/three-plan-research-download\?/g)||[]).length,3);
 assert(bodyEl.innerHTML.includes('from=2026-12-07&to=2026-12-07&format=xlsx&datasetSignature='+preview.sourceDatasetSignature));
 window.AIML_LIVE_CFG.fixturesBase='javascript:alert(1)';render(preview);assert.doesNotMatch(bodyEl.innerHTML,/href=/);
});

import {projectThreePlanPublicDownload,serializeThreePlanPublicDownload} from './three-plan-research-report-export.js';
test('public exports preserve results and pooled statistics but exclude raw private provenance',async t=>{
 const i=integrated(t,true),d=buildThreePlanResearchDataset(i.options);
 const {datasetSignature,...body}=structuredClone(d);
 for(const p of body.plans)for(const r of p.picks){r.finalResultProvenance.sources=[{rawPath:'/private/evidence',secret:'PRIVATE_SENTINEL'}];r.internal='PRIVATE_SENTINEL';}
 for(const r of body.matchResults)r.finalResultProvenance.sources=[{secret:'PRIVATE_SENTINEL'}];
 const input={...body,datasetSignature:signature(body)},pub=projectThreePlanPublicDownload(input);
 assert.equal(pub.sourceDatasetSignature,input.datasetSignature);
 assert.notEqual(pub.datasetSignature,input.datasetSignature);
 assert.deepEqual(pub.plans.map(p=>p.summary),d.plans.map(p=>p.summary));
 assert.deepEqual(pub.plans.map(p=>p.byMarket),d.plans.map(p=>p.byMarket));
 assert(pub.plans.flatMap(p=>p.picks).every(r=>r.finalResultProvenance.verifiedFinalTruth&&r.finalScore.scoreKey&&!('checkpointSignature' in r)&&!('sources' in r.finalResultProvenance)));
 for(const format of ['json','csv','xlsx']){
  const out=await serializeThreePlanPublicDownload(input,format);assert.equal(out.datasetSignature,pub.datasetSignature);
  if(format==='json')assert.deepEqual(JSON.parse(out.bytes),pub);
  if(format==='csv'){assert.doesNotMatch(out.bytes.toString(),/PRIVATE_SENTINEL|\/private\/evidence/);assert.equal(csvRows(out.bytes).find(r=>r.key==='sourceDatasetSignature').value,input.datasetSignature);}
  if(format==='xlsx'){const {default:ExcelJS}=await import('exceljs');const wb=new ExcelJS.Workbook();await wb.xlsx.load(out.bytes);for(const sh of wb.worksheets)sh.eachRow(row=>row.eachCell(cell=>assert.doesNotMatch(String(cell.value),/PRIVATE_SENTINEL|\/private\/evidence/)));}
 }
 assert.match((await serializeThreePlanResearchDataset(input,'json')).bytes.toString(),/PRIVATE_SENTINEL/);
});

import {buildThreePlanReceiptInventory,verifyThreePlanReceiptInventory} from './three-plan-research-report-receipt-inventory.js';
test('receipt collection inventory binds exact committed candidates and verifies complete externally supplied signatures',t=>{
 const i=integrated(t),o=i.options,head=i.git('rev-parse','HEAD'),scope={repoRoot:o.repoRoot,head,day:o.startDay,expectedRepository:o.expectedRepository};
 const inventory=buildThreePlanReceiptInventory(scope);
 assert.equal(inventory.requests.length,3);assert.deepEqual(inventory,buildThreePlanReceiptInventory(scope));
 assert(inventory.requests.every(r=>!('observedAt' in r)&&!('signature' in r)));
 const receipts=Object.values(o.anchorsByPlan).flatMap(a=>a.flatMap(x=>x.receipts));
 const verified=verifyThreePlanReceiptInventory({...scope,authority:o.authority,receipts});
 assert.equal(verified.status,'RECEIPTS_VERIFIED');assert.equal(verified.publicationAuthorized,false);
 assert.deepEqual(Object.values(verified.groups).map(x=>x.length),[1,1,1]);
 assert.throws(()=>verifyThreePlanReceiptInventory({...scope,authority:o.authority,receipts:receipts.slice(1)}),/coverage/);
 assert.throws(()=>verifyThreePlanReceiptInventory({...scope,authority:o.authority,receipts:[receipts[0],receipts[0],receipts[2]]}),/coverage/);
 assert.throws(()=>verifyThreePlanReceiptInventory({...scope,authority:o.authority,receipts:receipts.map((r,n)=>n===0?{...r,observedAt:'2026-12-07T08:16:00.000Z'}:r)}),/signature_invalid/);
 assert.equal(i.git('status','--porcelain'),'');
});

import {collectThreePlanExternalReceipts} from './three-plan-research-report-receipt-client.js';
test('external receipt transport is default-off and accepts only exact independently signed inventory responses',async t=>{
 const i=integrated(t),o=i.options,scope={repoRoot:o.repoRoot,head:i.git('rev-parse','HEAD'),day:o.startDay,expectedRepository:o.expectedRepository};
 const file=path.join(o.repoRoot,'issuer-admission.json');
 const admission={schema:'ai-matchlab.three-plan-trust-admission.v1',repository:o.expectedRepository,authorityId:o.authority.authorityId,keyId:o.authority.keyId,publicKeySha256:o.authority.expectedKeySha256,purpose:'RESEARCH_RECEIPT_VERIFICATION',custodyEvidenceSha256:'a'.repeat(64)};
 const bytes=Buffer.from(JSON.stringify(admission));fs.writeFileSync(file,bytes);
 const env={AIML_THREE_PLAN_RECEIPT_COLLECTION_ENABLED:'1',AIML_THREE_PLAN_RECEIPT_ISSUER_URL:'https://issuer.example.invalid/receipts',AIML_THREE_PLAN_TRUST_ADMISSION_FILE:file,AIML_THREE_PLAN_TRUST_ADMISSION_SHA256:digest(bytes)};
 const receipts=Object.values(o.anchorsByPlan).flatMap(a=>a.flatMap(x=>x.receipts));
 const inventory=buildThreePlanReceiptInventory(scope);
 const result={schema:'ai-matchlab.three-plan-receipt-response.v1',inventorySignature:inventory.inventorySignature,receipts};
 const respond=r=>new Response(JSON.stringify(r),{headers:{'Content-Type':'application/json'}});
 const transport=async(url,options)=>{
  assert.equal(url,env.AIML_THREE_PLAN_RECEIPT_ISSUER_URL);assert.equal(options.redirect,'error');
  assert.deepEqual(JSON.parse(options.body),inventory);return respond(result);
 };
 assert.equal((await collectThreePlanExternalReceipts({scope,config:o,env:{},transport:()=>{throw Error('must not call');}})).status,'DISABLED');
 const verified=await collectThreePlanExternalReceipts({scope,config:o,env,transport});
 assert.equal(verified.status,'RECEIPTS_VERIFIED');assert.equal(verified.publicationAuthorized,false);
 await assert.rejects(collectThreePlanExternalReceipts({scope,config:o,env,transport:async()=>respond({...result,inventorySignature:'0'.repeat(64)})}),/client_binding/);
 await assert.rejects(collectThreePlanExternalReceipts({scope,config:o,env,transport:async()=>respond({...result,receipts:receipts.slice(1)})}),/coverage/);
 await assert.rejects(collectThreePlanExternalReceipts({scope,config:o,env:{...env,AIML_THREE_PLAN_RECEIPT_ISSUER_URL:'http://issuer.example.invalid'},transport}),/client_url/);
 await assert.rejects(collectThreePlanExternalReceipts({scope,config:o,env,transport:async()=>new Response('unavailable',{status:503})}),/client_response/);
});

import {collectOrReuseThreePlanReceipts} from './three-plan-research-report-receipt-store.js';
test('receipt store reuses verified immutable evidence without network and rejects corruption',async t=>{
 const i=integrated(t),o=i.options,scope={repoRoot:o.repoRoot,head:i.git('rev-parse','HEAD'),day:o.startDay,expectedRepository:o.expectedRepository};
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'abc-receipt-store-')));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const file=path.join(root,'trust.json');
 const bytes=Buffer.from(JSON.stringify({schema:'ai-matchlab.three-plan-trust-admission.v1',repository:o.expectedRepository,authorityId:o.authority.authorityId,keyId:o.authority.keyId,publicKeySha256:o.authority.expectedKeySha256,purpose:'RESEARCH_RECEIPT_VERIFICATION',custodyEvidenceSha256:'a'.repeat(64)}));
 fs.writeFileSync(file,bytes);
 const env={AIML_THREE_PLAN_RECEIPT_COLLECTION_ENABLED:'1',AIML_THREE_PLAN_RECEIPT_STORE_ENABLED:'1',AIML_THREE_PLAN_RECEIPT_STORE_ROOT:root,AIML_THREE_PLAN_RECEIPT_ISSUER_URL:'https://issuer.example.invalid/receipts',AIML_THREE_PLAN_TRUST_ADMISSION_FILE:file,AIML_THREE_PLAN_TRUST_ADMISSION_SHA256:digest(bytes)};
 const receipts=Object.values(o.anchorsByPlan).flatMap(a=>a.flatMap(x=>x.receipts));
 const inventory=buildThreePlanReceiptInventory(scope);
 let calls=0;
 const transport=async()=>{calls++;return new Response(JSON.stringify({schema:'ai-matchlab.three-plan-receipt-response.v1',inventorySignature:inventory.inventorySignature,receipts}),{headers:{'Content-Type':'application/json'}});};
 const opts={scope,config:o,env,transport};
 assert.equal((await collectOrReuseThreePlanReceipts({...opts,env:{}})).status,'DISABLED');
 const first=await collectOrReuseThreePlanReceipts(opts);
 assert.equal(first.storageStatus,'CREATED');assert.equal(calls,1);
 const second=await collectOrReuseThreePlanReceipts(opts);
 assert.equal(second.storageStatus,'REUSED');assert.equal(second.sha256,first.sha256);assert.equal(calls,1);
 assert.equal(fs.readdirSync(root).length,5);
 await assert.rejects(collectOrReuseThreePlanReceipts({...opts,env:{...env,AIML_THREE_PLAN_RECEIPT_STORE_ROOT:o.repoRoot}}),/store_overlap/);
 fs.writeFileSync(first.file,'{}');
 await assert.rejects(collectOrReuseThreePlanReceipts(opts),/store_binding/);
 assert.equal(calls,1);assert.equal(fs.readFileSync(first.file,'utf8'),'{}');
 assert.equal(i.git('status','--porcelain'),'');
});

test('receipt store reuses candidate receipts across a changed history head without contacting issuer',async t=>{
 const i=integrated(t),o=i.options,scope={repoRoot:o.repoRoot,head:i.git('rev-parse','HEAD'),day:o.startDay,expectedRepository:o.expectedRepository};
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'abc-receipt-reuse-')));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const file=path.join(root,'trust.json');
 const bytes=Buffer.from(JSON.stringify({schema:'ai-matchlab.three-plan-trust-admission.v1',repository:o.expectedRepository,authorityId:o.authority.authorityId,keyId:o.authority.keyId,publicKeySha256:o.authority.expectedKeySha256,purpose:'RESEARCH_RECEIPT_VERIFICATION',custodyEvidenceSha256:'a'.repeat(64)}));
 fs.writeFileSync(file,bytes);
 const env={AIML_THREE_PLAN_RECEIPT_COLLECTION_ENABLED:'1',AIML_THREE_PLAN_RECEIPT_STORE_ENABLED:'1',AIML_THREE_PLAN_RECEIPT_STORE_ROOT:root,AIML_THREE_PLAN_RECEIPT_ISSUER_URL:'https://issuer.example.invalid/receipts',AIML_THREE_PLAN_TRUST_ADMISSION_FILE:file,AIML_THREE_PLAN_TRUST_ADMISSION_SHA256:digest(bytes)};
 const receipts=Object.values(o.anchorsByPlan).flatMap(a=>a.flatMap(x=>x.receipts));
 const inventory=buildThreePlanReceiptInventory(scope);
 const transport=async()=>new Response(JSON.stringify({schema:'ai-matchlab.three-plan-receipt-response.v1',inventorySignature:inventory.inventorySignature,receipts}),{headers:{'Content-Type':'application/json'}});
 const first=await collectOrReuseThreePlanReceipts({scope,config:o,env,transport});
 assert.equal(first.storageStatus,'CREATED');
 i.git('commit','--allow-empty','-m','advance unrelated history');
 const next={...scope,head:i.git('rev-parse','HEAD')};
 const second=await collectOrReuseThreePlanReceipts({scope:next,config:o,env,transport:()=>{throw Error('must not contact issuer');}});
 assert.equal(second.storageStatus,'CREATED');assert.notEqual(first.inventorySignature,second.inventorySignature);assert.deepEqual(first.groups,second.groups);
 const partial=await collectThreePlanExternalReceipts({scope:next,config:o,env,priorReceipts:receipts.slice(0,2),transport:async(url,opt)=>{
  const body=JSON.parse(opt.body);assert.deepEqual(body.requestedPaths,[receipts[2].repoPath]);
  return new Response(JSON.stringify({schema:'ai-matchlab.three-plan-receipt-response.v1',inventorySignature:body.inventorySignature,receipts:[receipts[2]]}),{headers:{'Content-Type':'application/json'}});
 }});
 assert.deepEqual(partial.groups,first.groups);
});

import {collectThreePlanWorkflowReceipts} from '../jobs/collect-three-plan-receipts.mjs';
test('workflow receipt hook is dormant, checks remote head and isolates research HOLD',async t=>{
 const i=integrated(t),root=i.options.repoRoot,head=i.git('rev-parse','HEAD'),day=i.options.startDay;
 const env={GITHUB_ACTIONS:'true',GITHUB_REF_NAME:'main',GITHUB_REPOSITORY:'pierros1402/Ai-MatchLab-ultra-ui-new',AIML_THREE_PLAN_WORKFLOW_RECEIPTS_ENABLED:'1',AIML_MARKET_SELECTED_PLAN_A_ENABLED:'1',AIML_COMMON_MATCH_PLAN_B_CHECKPOINT_ENABLED:'1',AIML_SHADOW_PLAN_C_CHECKPOINT_ENABLED:'1',AIML_THREE_PLAN_RECEIPT_COLLECTION_ENABLED:'1',AIML_THREE_PLAN_RECEIPT_STORE_ENABLED:'1'};
 const config={...i.options,expectedRepository:env.GITHUB_REPOSITORY};
 let calls=0;
 const options={day,root,env,loadConfig:()=>config,git:args=>args[0]==='rev-parse'?head:head+' refs/heads/main',collect:async({scope})=>{calls++;assert.equal(scope.head,head);return {status:'RECEIPTS_VERIFIED',publicationAuthorized:false,storageStatus:'CREATED',inventorySignature:'a'.repeat(64),sha256:'b'.repeat(64)};}};
 assert.equal((await collectThreePlanWorkflowReceipts({...options,env:{}})).status,'DISABLED');
 assert.equal((await collectThreePlanWorkflowReceipts({...options,env:{...env,GITHUB_REF_NAME:'feature'}})).reason,'workflow_scope');
 assert.equal((await collectThreePlanWorkflowReceipts({...options,git:args=>args[0]==='rev-parse'?head:'0'.repeat(40)})).reason,'workflow_remote_head_unconfirmed');
 assert.equal(calls,0);
 assert.equal((await collectThreePlanWorkflowReceipts(options)).status,'RECEIPTS_VERIFIED');
 assert.equal(calls,1);
 assert.equal((await collectThreePlanWorkflowReceipts({...options,collect:async()=>{throw Error('issuer offline');}})).status,'HOLD');
 assert.equal(i.git('status','--porcelain'),'');
});

import {buildThreePlanTimestampSubject,evaluateThreePlanTimestampSubject} from './three-plan-research-report-timestamp-subject.js';
test('timestamp subjects bind all three original Git candidate bytes and reject substituted deadlines',t=>{
 const i=integrated(t),o=i.options,scope={repoRoot:o.repoRoot,head:i.git('rev-parse','HEAD'),day:o.startDay,expectedRepository:o.expectedRepository};
 const inventory=buildThreePlanReceiptInventory(scope);
 for(const [index,request] of inventory.requests.entries()){
  const args={...scope,request},subject=buildThreePlanTimestampSubject(args);
  assert.equal(subject.plan,['A','B','C'][index]);
  assert.equal(subject.sha256,request.sha256);
  const input={...args,subject,observedAt:o.startDay+'T09:00:00.000Z',accuracyMs:1000};
  const result=evaluateThreePlanTimestampSubject(input);
  assert.equal(result.status,'TIMESTAMP_WINDOW_ONLY');
  assert.equal(result.independentRemoteObservationVerified,false);
  assert.equal(result.publicationAuthorized,false);
  assert.throws(()=>evaluateThreePlanTimestampSubject({...input,subject:{...subject,kickoffs:[]}}),/subject_mismatch/);
  assert.throws(()=>evaluateThreePlanTimestampSubject({...input,observedAt:o.startDay+'T18:00:00.000Z'}),/outside_window/);
  assert.throws(()=>evaluateThreePlanTimestampSubject({...input,accuracyMs:undefined}),/accuracy_required/);
  assert.throws(()=>buildThreePlanTimestampSubject({...args,request:{...request,commit:scope.head}}),/subject_commit/);
 }
 assert.equal(i.git('status','--porcelain'),'');
});

import {verifyThreePlanCombinedEvidence} from './three-plan-research-report-combined-evidence.js';
test('combined candidate evidence fails closed on absent trust and unrelated archived bytes',t=>{
 const i=integrated(t),o=i.options,scope={repoRoot:o.repoRoot,head:i.git('rev-parse','HEAD'),day:o.startDay,expectedRepository:o.expectedRepository};
 for(const request of buildThreePlanReceiptInventory(scope).requests){
  assert.throws(()=>verifyThreePlanCombinedEvidence({...scope,request}),/combined_trust/);
  const trust={repository:o.expectedRepository,workflow:'.github/workflows/test.yml',sourceCommit:scope.head};
  assert.throws(()=>verifyThreePlanCombinedEvidence({...scope,request,trust,bundleBytes:Buffer.from('{}'),responseBytes:Buffer.from('bad'),requestBytes:Buffer.from('bad')}),/rfc3161_inputs/);
  assert.throws(()=>verifyThreePlanCombinedEvidence({...scope,request,trust:{...trust,repository:'other/repo'},bundleBytes:Buffer.from('{}')}),/combined_trust/);
 }
 assert.equal(i.git('status','--porcelain'),'');
});

import {collectThreePlanWorkflowCombined} from '../jobs/collect-three-plan-combined-evidence.mjs';
test('combined workflow hook is default-off, exact remote main bound and research only',async t=>{
 const i=integrated(t),o=i.options,head=i.git('rev-parse','HEAD');
 const env={GITHUB_ACTIONS:'true',GITHUB_REF_NAME:'main',GITHUB_REPOSITORY:'pierros1402/Ai-MatchLab-ultra-ui-new',AIML_THREE_PLAN_COMBINED_WORKFLOW_ENABLED:'1',AIML_MARKET_SELECTED_PLAN_A_ENABLED:'1',AIML_COMMON_MATCH_PLAN_B_CHECKPOINT_ENABLED:'1',AIML_SHADOW_PLAN_C_CHECKPOINT_ENABLED:'1',AIML_THREE_PLAN_COMBINED_COLLECTION_ENABLED:'1',AIML_THREE_PLAN_COMBINED_STORE_ENABLED:'1'};
 let calls=0;
 const args={day:o.startDay,env,root:o.repoRoot,loadConfig:()=>({...o,expectedRepository:env.GITHUB_REPOSITORY}),git:a=>a[0]==='rev-parse'?head:head+'\trefs/heads/main',collect:async x=>{calls++;assert.equal(x.scope.head,head);assert.equal(x.issue,undefined);return {status:'COMBINED_RESEARCH_COLLECTION_VERIFIED',publicationAuthorized:false,independentRemoteObservationVerified:false,entries:[{},{},{}]};}};
 assert.equal((await collectThreePlanWorkflowCombined({...args,env:{}})).status,'DISABLED');
 assert.equal((await collectThreePlanWorkflowCombined({...args,env:{...env,GITHUB_REF_NAME:'other'}})).reason,'workflow_scope');
 assert.equal((await collectThreePlanWorkflowCombined({...args,git:a=>a[0]==='rev-parse'?head:'0'.repeat(40)})).reason,'workflow_remote_head_unconfirmed');
 assert.equal(calls,0);
 const r=await collectThreePlanWorkflowCombined(args);assert.equal(r.count,3);assert.equal(r.publicationAuthorized,false);assert.equal(calls,1);
 assert.equal((await collectThreePlanWorkflowCombined({...args,collect:async()=>{throw Error('missing proof');}})).status,'HOLD');
});

import {createThreePlanCombinedIssuer} from './three-plan-research-report-combined-issuer.js';
test('combined issuer transport binds exact subjects, stays default-off and rejects untrusted responses',async t=>{
 const i=integrated(t),o=i.options,scope={repoRoot:o.repoRoot,head:i.git('rev-parse','HEAD'),day:o.startDay,expectedRepository:o.expectedRepository};
 const env={AIML_THREE_PLAN_COMBINED_ISSUER_ENABLED:'1',AIML_THREE_PLAN_COMBINED_ISSUER_URL:'https://issuer.example.invalid/proofs'};
 assert.equal(createThreePlanCombinedIssuer({env:{}}),undefined);
 assert.throws(()=>createThreePlanCombinedIssuer({env:{...env,AIML_THREE_PLAN_COMBINED_ISSUER_URL:'http://issuer.example.invalid'}}),/issuer_url/);
 for(const request of buildThreePlanReceiptInventory(scope).requests){
  const subject=buildThreePlanTimestampSubject({...scope,request}),subjectBytes=Buffer.from(JSON.stringify(subject)+'\n');
  const body={schema:'ai-matchlab.three-plan-combined-issuer-response.v1',subjectSha256:digest(subjectBytes),bundle:'YQ==',query:'Yg==',response:'Yw=='};
  const reply=(data)=>new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}});
  const issue=createThreePlanCombinedIssuer({env,transport:async(url,opt)=>{assert.equal(url,env.AIML_THREE_PLAN_COMBINED_ISSUER_URL);assert.equal(opt.redirect,'error');assert.equal(JSON.parse(opt.body).subjectSha256,body.subjectSha256);return reply(body);}});
  const proof=await issue({request,subject,subjectBytes});assert.deepEqual(proof,{bundleBytes:Buffer.from('a'),requestBytes:Buffer.from('b'),responseBytes:Buffer.from('c')});
  for(const patch of [{subjectSha256:'0'.repeat(64)},{bundle:'invalid!'},{publicationAuthorized:true}])await assert.rejects(createThreePlanCombinedIssuer({env,transport:async()=>reply({...body,...patch})})({request,subject,subjectBytes}));
  await assert.rejects(issue({request,subject,subjectBytes:Buffer.from('wrong')}),/issuer_subject/);
 }
});

import {admitThreePlanIssuerRequest} from './three-plan-research-report-combined-issuer-admission.js';
test('issuer preflight reconstructs exact candidates and denies stale mirror, drift and late requests',t=>{
 const i=integrated(t),o=i.options,expectedRepository='pierros1402/Ai-MatchLab-ultra-ui-new',head=i.git('rev-parse','HEAD'),scope={repoRoot:o.repoRoot,head,day:o.startDay,expectedRepository};
 const env={AIML_THREE_PLAN_COMBINED_ISSUER_SERVER_ENABLED:'1'};
 const git=args=>args[0]==='remote'?'https://github.com/'+expectedRepository+'.git':args[0]==='ls-remote'?head+'\trefs/heads/main':args[1]==='--is-shallow-repository'?'false':head;
 assert.equal(admitThreePlanIssuerRequest({env:{}}).status,'DISABLED');
 for(const request of buildThreePlanReceiptInventory(scope).requests){
  const subject=buildThreePlanTimestampSubject({...scope,request}),subjectSha256=digest(Buffer.from(JSON.stringify(subject)+'\n'));
  const r={schema:'ai-matchlab.three-plan-combined-issuer-request.v1',request,subject,subjectSha256,publicationAuthorized:false};
  const args={body:Buffer.from(JSON.stringify(r)),repoRoot:o.repoRoot,expectedRepository,maximumAccuracyMs:1000,env,git,now:()=>Date.parse(o.startDay+'T09:00:00Z')};
  const result=admitThreePlanIssuerRequest(args);
  assert.equal(result.status,'ISSUER_PREFLIGHT_ONLY');assert.equal(result.publicationAuthorized,false);assert.equal(result.independentRemoteObservationVerified,false);
  assert.throws(()=>admitThreePlanIssuerRequest({...args,body:Buffer.from(JSON.stringify({...r,subjectSha256:'0'.repeat(64)}))}),/admission_subject/);
  assert.throws(()=>admitThreePlanIssuerRequest({...args,git:a=>a[0]==='rev-parse'&&a[1]==='HEAD'?'0'.repeat(40):git(a)}),/stale_mirror/);
  let reads=0;
  assert.throws(()=>admitThreePlanIssuerRequest({...args,git:a=>a[0]==='ls-remote'&&++reads===2?'0'.repeat(40)+' refs/heads/main':git(a)}),/remote_drift/);
  assert.throws(()=>admitThreePlanIssuerRequest({...args,now:()=>Date.parse(o.startDay+'T18:00:00Z')}),/outside_window/);
 }
 assert.equal(i.git('status','--porcelain'),'');
});

import {createThreePlanCombinedBackend} from './three-plan-research-report-combined-backend.js';
import {startThreePlanCombinedIssuer} from '../jobs/run-three-plan-combined-issuer.mjs';
test('backend contract separates idempotent issuance and lookup, startup remains default off',async t=>{
 const i=integrated(t),o=i.options,scope={repoRoot:o.repoRoot,head:i.git('rev-parse','HEAD'),day:o.startDay,expectedRepository:o.expectedRepository};
 assert.equal((await startThreePlanCombinedIssuer({env:{}})).status,'DISABLED');
 assert.equal(createThreePlanCombinedBackend({env:{}}),undefined);
 const env={AIML_THREE_PLAN_COMBINED_BACKEND_ENABLED:'1',AIML_THREE_PLAN_COMBINED_BACKEND_URL:'https://backend.example.invalid/operations/',AIML_THREE_PLAN_COMBINED_BACKEND_TOKEN:'a'.repeat(43)};
 for(const request of buildThreePlanReceiptInventory(scope).requests){
  const subject=buildThreePlanTimestampSubject({...scope,request}),subjectBytes=Buffer.from(JSON.stringify(subject)+'\n'),operationId=digest(subjectBytes);
  const op={request,subject,subjectBytes,operationId},calls=[];
  const data={schema:'ai-matchlab.combined-backend-proof.v1',operationId,subjectSha256:digest(subjectBytes),bundle:'YQ==',query:'Yg==',response:'Yw=='};
  const backend=createThreePlanCombinedBackend({env,transport:async(url,opt)=>{calls.push(opt.method);assert.equal(url,env.AIML_THREE_PLAN_COMBINED_BACKEND_URL+operationId);if(opt.method==='GET')assert.equal(opt.body,undefined);else assert.equal(opt.headers['Idempotency-Key'],operationId);return new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}});}});
  assert.deepEqual(await backend.issue(op),await backend.reconcile(op));assert.deepEqual(calls,['POST','GET']);
  const missing=createThreePlanCombinedBackend({env,transport:async()=>new Response(null,{status:404})});
  assert.equal(await missing.reconcile(op),null);await assert.rejects(missing.issue(op));
  const wrong=createThreePlanCombinedBackend({env,transport:async()=>new Response(JSON.stringify({...data,operationId:'0'.repeat(64)}),{headers:{'Content-Type':'application/json'}})});
  await assert.rejects(wrong.reconcile(op),/backend_binding/);
 }
});

test('partial combined inventory never relaxes the strict receipt inventory',t=>{
 const i=integrated(t),o=i.options,scope={repoRoot:o.repoRoot,head:i.git('rev-parse','HEAD'),day:o.startDay,expectedRepository:o.expectedRepository};
 const full=buildThreePlanReceiptInventory(scope);
 const partialScope={...scope,head:full.requests[0].commit};
 assert.throws(()=>buildThreePlanReceiptInventory(partialScope),/plan_missing/);
 const partial=buildThreePlanReceiptInventory({...partialScope,allowIncomplete:true});
 assert.equal(partial.requests.length,1);assert.deepEqual(partial.missingPlans,['B','C']);
 assert.deepEqual(partial.requests[0],full.requests[0]);assert.equal(partial.publicationAuthorized,false);
});

test('workflow cross-day recovery prioritizes current day and retains old HOLD without skipping independent days',async t=>{
 const i=integrated(t),o=i.options,head=i.git('rev-parse','HEAD');
 const env={GITHUB_ACTIONS:'true',GITHUB_REF_NAME:'main',GITHUB_REPOSITORY:'pierros1402/Ai-MatchLab-ultra-ui-new',AIML_THREE_PLAN_COMBINED_WORKFLOW_ENABLED:'1',AIML_MARKET_SELECTED_PLAN_A_ENABLED:'1',AIML_COMMON_MATCH_PLAN_B_CHECKPOINT_ENABLED:'1',AIML_SHADOW_PLAN_C_CHECKPOINT_ENABLED:'1',AIML_THREE_PLAN_COMBINED_COLLECTION_ENABLED:'1',AIML_THREE_PLAN_COMBINED_STORE_ENABLED:'1',AIML_THREE_PLAN_COMBINED_RECOVERY_ENABLED:'1',AIML_THREE_PLAN_COMBINED_RECOVERY_START_DAY:'2026-12-01'};
 const calls=[];
 const args={day:'2026-12-09',env,root:o.repoRoot,loadConfig:()=>({...o,expectedRepository:env.GITHUB_REPOSITORY}),git:a=>a[0]==='rev-parse'?head:a[0]==='ls-tree'?'data/market-selected-plan-a-candidates/2026-12-07/a.json\ndata/shadow-plan-c-candidates/2026-12-08/c.json\ndata/common-match-plan-b-candidates/2026-12-08/b.json':head+' refs/heads/main',collect:async({scope})=>{calls.push(scope.day);if(scope.day==='2026-12-07')throw Error('offline');return {status:'COMBINED_RESEARCH_COLLECTION_VERIFIED',publicationAuthorized:false,independentRemoteObservationVerified:false,entries:[{}]};}};
 const r=await collectThreePlanWorkflowCombined(args);
 assert.deepEqual(calls,['2026-12-09','2026-12-07','2026-12-08']);
 assert.equal(r.status,'HOLD');assert.equal(r.days[0].status,'COMBINED_RESEARCH_COLLECTION_VERIFIED');assert.equal(r.days[1].status,'HOLD');assert.equal(r.days[2].status,'COMBINED_RESEARCH_COLLECTION_VERIFIED');
 assert.equal((await collectThreePlanWorkflowCombined({...args,env:{...env,AIML_THREE_PLAN_COMBINED_RECOVERY_START_DAY:'2026-02-30'}})).reason,'workflow_recovery_start_invalid');
});

test('historical recovery rotates bounded batches without permanent age ceiling',async t=>{
 const i=integrated(t),o=i.options,head=i.git('rev-parse','HEAD');
 const historical=Array.from({length:400},(_,n)=>new Date(Date.UTC(2025,0,1+n)).toISOString().slice(0,10));
 const env={GITHUB_ACTIONS:'true',GITHUB_REF_NAME:'main',GITHUB_REPOSITORY:'pierros1402/Ai-MatchLab-ultra-ui-new',AIML_THREE_PLAN_COMBINED_WORKFLOW_ENABLED:'1',AIML_MARKET_SELECTED_PLAN_A_ENABLED:'1',AIML_COMMON_MATCH_PLAN_B_CHECKPOINT_ENABLED:'1',AIML_SHADOW_PLAN_C_CHECKPOINT_ENABLED:'1',AIML_THREE_PLAN_COMBINED_COLLECTION_ENABLED:'1',AIML_THREE_PLAN_COMBINED_STORE_ENABLED:'1',AIML_THREE_PLAN_COMBINED_RECOVERY_ENABLED:'1',AIML_THREE_PLAN_COMBINED_RECOVERY_START_DAY:'2025-01-01',GITHUB_RUN_NUMBER:'400'};
 const calls=[];
 const args={day:'2026-12-09',env,root:o.repoRoot,clock:()=>0,loadConfig:()=>({...o,expectedRepository:env.GITHUB_REPOSITORY}),git:a=>a[0]==='rev-parse'?head:a[0]==='ls-tree'?historical.map(d=>'data/market-selected-plan-a-candidates/'+d+'/a.json').join('\n'):head+' refs/heads/main',collect:async({scope})=>{calls.push(scope.day);return {status:'COMBINED_RESEARCH_COLLECTION_VERIFIED',publicationAuthorized:false,independentRemoteObservationVerified:false,entries:[{}]};}};
 const r=await collectThreePlanWorkflowCombined(args);
 assert.equal(r.status,'HOLD');assert.equal(r.deferredHistoricalDays,392);
 assert.deepEqual(calls,['2026-12-09',historical[399],...historical.slice(0,7)]);
 calls.length=0;let ticks=0;
 const budget=await collectThreePlanWorkflowCombined({...args,clock:()=>ticks++===0?0:180000});
 assert.deepEqual(calls,['2026-12-09']);assert.equal(budget.days.filter(d=>d.reason==='recovery_budget_deferred').length,8);
});


test('release version agrees with visible UI and Value cache revisions advance',()=>{
 const v=JSON.parse(fs.readFileSync(new URL('../../version.json',import.meta.url),'utf8'));
 const html=fs.readFileSync(new URL('../../index.html',import.meta.url),'utf8');
 assert.match(v.version,/^\d+\.\d+\.\d+$/);
 assert(html.includes('id="app-version">v'+v.version+'</div>'));
 for(const [asset,previous] of [['assets/js/live/value-adapter.js',5],['assets/js/ui/value-picks.js',9]]){
  const prefix='src="'+asset+'?v=';
  const matches=html.split(prefix);
  assert.equal(matches.length,2);
  const revision=matches[1].split('"')[0];
  assert.match(revision,/^[1-9]\d*$/);
  assert(Number.isSafeInteger(Number(revision))&&Number(revision)>previous);
 }
});
test('all three research cards share identical structural slots for populated and unavailable plans',t=>{
 const i=integrated(t),preview=projectThreePlanResearchPreview(buildThreePlanResearchDataset(i.options));
 const source=fs.readFileSync(new URL('../../assets/js/ui/value-picks.js',import.meta.url),'utf8');
 const start=source.indexOf('  function renderThreePlanResearchPreview('),end=source.indexOf('  function renderPlanComparison(',start);
 const bodyEl={innerHTML:''},headWrapEl={innerHTML:''};
 const render=vm.runInNewContext(source.slice(start,end)+'\nrenderThreePlanResearchPreview',{bodyEl,headWrapEl,esc:String,hitRateLabel:String,hideAnalyzingIfHasPicks(){},window:{},root:{}});
 preview.plans[1]={...preview.plans[1],status:'HOLD',picks:null,summary:null,byMarket:null};
 render(preview);
 const cards=bodyEl.innerHTML.split('<div class="value-plan-card">').slice(1);
 assert.equal(cards.length,3);
 for(let n=0;n<3;n++){
  const card=cards[n];assert(card.includes('<div class="value-plan-title">Plan '+['A','B','C'][n]+'</div>'));
  assert.equal((card.match(/class="value-plan-rows"/g)||[]).length,1);
  for(const name of ['Over / Under 2.5','BTTS','1X2'])assert(card.includes(name+' • '));
  assert(card.indexOf('value-plan-rows')<card.lastIndexOf('value-plan-summary'));
 }
 assert(cards[1].includes('Μη διαθέσιμα στοιχεία.'));
});

test('prospective refresh preserves same-day legacy comparison but revokes stale research on failure',async()=>{
 const source=fs.readFileSync(new URL('../../assets/js/live/value-adapter.js',import.meta.url),'utf8');
 const start=source.indexOf('  async function refreshOnce('),end=source.indexOf('  // Only the Engine can settle',start);
 const day='2026-12-07',comparison={date:day},events=[];
 const window={AIML_LIVE_CFG:{threePlanProspectivePreviewEnabled:true},__AIML_LAST_VALUE:{date:day,comparison,threePlanProspectivePreview:{stale:true},threePlanResearchPreview:{stale:true}}};
 let prospective=null;
 const refresh=vm.runInNewContext('let refreshGeneration=0;'+source.slice(start,end)+'\nrefreshOnce',{window,validDay:()=>true,fetchValueComparison:async()=>null,fetchThreePlanResearchPreview:async()=>null,fetchThreePlanProspectivePreview:async()=>prospective,emitValuePayload:p=>events.push(p),unavailableComparisonPayload:(date,error)=>({date,error})});
 await refresh(day,{preserveOnError:true});
 assert.equal(events[0].comparison,comparison);assert.equal(events[0].threePlanProspectivePreview,null);assert.equal(events[0].threePlanResearchPreview,null);assert.equal(events[0].threePlanProspectiveRequested,true);
 prospective={date:day,fresh:true};await refresh(day,{preserveOnError:true});assert.equal(events[1].threePlanProspectivePreview,prospective);
 window.__AIML_LAST_VALUE={date:'2026-12-06',comparison};await refresh(day,{preserveOnError:true});assert.equal(events[2].comparison,undefined);
 window.__AIML_LAST_VALUE={date:day,comparison,researchRange:{from:day,to:day}};await refresh(day,{preserveOnError:true});assert.equal(events[3].comparison,undefined);
 await refresh(day);assert.equal(events[4].comparison,undefined);
 window.AIML_LIVE_CFG.threePlanProspectivePreviewEnabled=false;window.__AIML_LAST_VALUE={date:day,comparison,threePlanProspectiveRequested:true};await refresh(day,{preserveOnError:true});assert.equal(events[5].threePlanProspectiveRequested,undefined);
});
