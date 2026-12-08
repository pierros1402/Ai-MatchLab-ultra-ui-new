import {signature} from './unified-shadow.js';
import {buildThreePlanResearchDataset} from './three-plan-research-report-dataset.js';
const markets=['OU25','BTTS','1X2'];
const metrics=['picks','uniqueMatches','wins','losses','settled','voids','unresolved','hitRate'];
const fields=['homeTeam','awayTeam','leagueSlug','modelScores','modelScoreKind','date','plan','canonicalMatchId','market','pick','kickoffUtc','terminalStatus','result','reason','finalScore','finalResultProvenance','observationSignature','truthSourceSignature','checkpointSignature','journalSignature','timeEvidenceSignature'];
const matchFields=['date','canonicalMatchId','terminalStatus','finalScore','finalResultProvenance','truthSourceSignature'];
const columns=['section','plan','status','scope','key','value',...fields.filter(k=>k!=='plan'),...metrics.filter(k=>k!=='picks'),'pickCount','truthHead'];
const scalar=v=>v==null?null:typeof v==='object'?JSON.stringify(v):v;
function tabulate(d){
 const metadata=['schema','startDay','endDay','status','comparisonAvailable','commonTruth','publicationAuthorized','performanceCertified','zeroPicksCertified','sourceReportSignature','datasetSignature',...(d.composition?['composition']:[])].map(key=>({section:'metadata',key,value:scalar(d[key])}));
 const statistics=[],picks=[],matches=d.matchResults.map(r=>({section:'matchResult',...Object.fromEntries(matchFields.map(k=>[k,scalar(r[k])]))}));
 for(const p of d.plans){
  statistics.push({section:'plan',plan:p.label,status:p.status,key:'sourceReportSignature',value:p.sourceReportSignature});
  for(const [scope,s] of [['ALL',p.summary],...markets.map(m=>[m,p.byMarket?.[m]??null])]){
   statistics.push({section:'statistics',plan:p.label,status:p.status,scope,...Object.fromEntries(metrics.map(k=>[k==='picks'?'pickCount':k,s?.[k]??null]))});
  }
  for(const day of p.daily??[])for(const [scope,s] of [['ALL',day.summary],...markets.map(m=>[m,day.byMarket[m]])]){
   statistics.push({section:'dailyStatistics',date:day.date,truthHead:day.truthHead,truthSourceSignature:day.truthSourceSignature,plan:p.label,status:p.status,scope,...Object.fromEntries(metrics.map(k=>[k==='picks'?'pickCount':k,s[k]]))});
  }
  for(const r of p.picks??[])picks.push({section:'pick',...Object.fromEntries(fields.map(k=>[k,scalar(r[k])]))});
 }
 return {metadata,statistics,picks,matches};
}
// Prevent spreadsheet formula interpretation in CSV. JSON and XLSX preserve exact strings.
const csvCell=v=>{
 if(v==null)return '';
 let s=String(v);
 if(typeof v==='string'&&/^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(s))s="'"+s;
 return '"'+s.replaceAll('"','""')+'"';
};
export async function buildThreePlanResearchExport(options,format){
 if(!['json','csv','xlsx'].includes(format))throw Error('abc_export_format_invalid');
 return serializeThreePlanResearchDataset(buildThreePlanResearchDataset(options),format);
}
export async function serializeThreePlanResearchDataset(d,format){
 if(!['json','csv','xlsx'].includes(format))throw Error('abc_export_format_invalid');
 const {datasetSignature,...body}=d??{};
 if(typeof datasetSignature!=='string'||signature(body)!==datasetSignature||body.schema!=='ai-matchlab.three-plan-research-dataset.v1'||body.publicationAuthorized!==false||body.performanceCertified!==false)throw Error('abc_export_dataset_invalid');
 const prefix='three-plan-research-'+d.startDay+'_'+d.endDay;
 if(format==='json')return {filename:prefix+'.json',contentType:'application/json',bytes:Buffer.from(JSON.stringify(d,null,2)+'\n'),datasetSignature:d.datasetSignature,publicationAuthorized:false};
 const tables=tabulate(d);
 if(format==='csv'){
  const rows=Object.values(tables).flat();
  const csv=[columns.map(csvCell).join(','),...rows.map(r=>columns.map(k=>csvCell(r[k])).join(','))].join('\r\n')+'\r\n';
  return {filename:prefix+'.csv',contentType:'text/csv; charset=utf-8',bytes:Buffer.from(csv,'utf8'),datasetSignature:d.datasetSignature,publicationAuthorized:false};
 }
 const {default:ExcelJS}=await import('exceljs');
 const workbook=new ExcelJS.Workbook();
 const specs=[['Metadata',['section','key','value'],tables.metadata],['Statistics',['section','plan','status','scope','key','value','date','truthHead','truthSourceSignature',...metrics.map(k=>k==='picks'?'pickCount':k)],tables.statistics],['Picks',['section',...fields],tables.picks],['Match Results',['section',...matchFields],tables.matches]];
 for(const [name,keys,rows] of specs){
  const sheet=workbook.addWorksheet(name,{views:[{state:'frozen',ySplit:1}]});
  sheet.columns=keys.map(key=>({header:key,key,width:key.endsWith('Signature')?28:key==='finalResultProvenance'?44:key==='canonicalMatchId'?30:19}));
  for(const row of rows)sheet.addRow(row);
  sheet.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}};
  sheet.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF243B53'}};
  sheet.autoFilter={from:{row:1,column:1},to:{row:1,column:keys.length}};
  if(keys.includes('hitRate'))sheet.getColumn('hitRate').numFmt='0.00%';
 }
 const bytes=Buffer.from(await workbook.xlsx.writeBuffer());
 return {filename:prefix+'.xlsx',contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',bytes,datasetSignature:d.datasetSignature,publicationAuthorized:false};
}
