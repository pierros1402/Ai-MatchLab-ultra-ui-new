import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const day='2026-12-09';
const ui=fs.readFileSync(new URL('../../assets/js/ui/value-picks.js',import.meta.url),'utf8');
const adapter=fs.readFileSync(new URL('../../assets/js/live/value-adapter.js',import.meta.url),'utf8');
const html=fs.readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const start=ui.indexOf('  function renderProspectiveResearchSection('),end=ui.indexOf('  function renderPlanComparison(',start);
const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const render=vm.runInNewContext(ui.slice(start,end)+'\nrenderProspectiveResearchSection',{esc});
const p={schema:'ai-matchlab.three-plan-prospective-preview.v1',date:day,status:'RESEARCH_ONLY',publicationAuthorized:false,performanceCertified:false,zeroPicksCertified:false,independentTrustedTimestamp:false,sourceProjectionSignature:'a'.repeat(64),plans:['Plan A','Plan B','Plan C'].map(label=>({label,status:'RESEARCH_ONLY',picks:[],summary:{},byMarket:{}}))};
test('missing or wrong day does not display a zero sample',()=>{
 for(const data of [null,{...p,date:'2026-12-08'}]){
  const out=render(data,day);assert.equal((out.match(/Μη διαθέσιμα στοιχεία/g)||[]).length,3);assert(!out.includes('μη πιστοποιημένο μηδενικό δείγμα'));
 }
});
test('all three cards share structure and distinguish uncertified empty sample',()=>{
 const out=render(p,day);assert.equal((out.match(/class="value-plan-card"/g)||[]).length,3);assert.equal((out.match(/μη πιστοποιημένο μηδενικό δείγμα/g)||[]).length,3);
});
test('populated rows escaped and not presented as settled',()=>{
 const q=structuredClone(p);q.plans[1].picks=[{homeTeam:'<script>',awayTeam:'Away',leagueName:'League',market:'BTTS',pick:'yes',modelScores:[.8,.9]}];const out=render(q,day);
 assert(out.includes('&lt;script&gt;'));assert(!out.includes('<script>'));assert(out.includes('80.0% / 90.0%'));assert(out.includes('Εκκρεμεί αξιολόγηση αποτελεσμάτων'));
});
test('adapter and UI remain independently gated, legacy retained, cache advanced',()=>{
 assert(adapter.includes('threePlanProspectivePreviewEnabled!==true'));assert(adapter.includes('threePlanProspectiveRequested:true'));assert(ui.includes('bodyEl.insertAdjacentHTML(\'beforeend\',renderProspectiveResearchSection'));assert(html.includes('threePlanProspectivePreviewEnabled: false'));assert(html.includes('value-adapter.js?v=7'));assert(html.includes('value-picks.js?v=11'));
});
