import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import {writeResearchWorkbook} from './write-research-workbook.js';
const specs=()=>[['Metadata',['key','value'],[{key:'formula',value:'=1+1'},{key:'xml',value:'Ελλάδα & < > " \' _x0041_\r\n'}]],['Statistics',['hitRate','picks'],[{hitRate:.75,picks:0},{hitRate:null,picks:null}]],['Picks',['team'],[]],['Match Results',['score'],[{score:'2-1'}]]];
test('independent ExcelJS reader preserves strings, values, missing cells and four sheets',async()=>{
 const b=await writeResearchWorkbook(specs()),wb=new ExcelJS.Workbook();await wb.xlsx.load(b);
 assert.deepEqual(wb.worksheets.map(s=>s.name),['Metadata','Statistics','Picks','Match Results']);
 assert.equal(wb.getWorksheet('Metadata').getCell('B2').value,'=1+1');
 // ExcelJS 4.4.0 does not decode ST_Xstring escapes in inline text.
 // Check its actual readback and separately decode the OOXML escape once,
 // without recursively interpreting the newly exposed literal token.
 const literal=wb.getWorksheet('Metadata').getCell('B3').value;
 assert.equal(literal,specs()[0][2][1].value.replace('_x0041_','_x005F_x0041_'));
 assert.equal(literal.replace(/_x([0-9a-fA-F]{4})_/g,(_,hex)=>String.fromCharCode(parseInt(hex,16))),specs()[0][2][1].value);
 assert.equal(wb.getWorksheet('Statistics').getCell('A2').value,.75);
 assert.equal(wb.getWorksheet('Statistics').getCell('A2').numFmt,'0.00%');
 assert.equal(wb.getWorksheet('Statistics').getCell('B2').value,0);
 assert.equal(wb.getWorksheet('Statistics').getCell('A3').value,null);
 assert.equal(wb.getWorksheet('Picks').rowCount,1);
 assert.equal(wb.getWorksheet('Metadata').views[0].state,'frozen');
 assert.equal(wb.getWorksheet('Metadata').getCell('A1').font.bold,true);
});
test('write-only workbook contains no formulas or external links',async()=>{
 const z=await JSZip.loadAsync(await writeResearchWorkbook(specs()));
 assert(!Object.keys(z.files).some(x=>/externalLink|vbaProject/.test(x)));
 const sheet=await z.file('xl/worksheets/sheet1.xml').async('string');
 assert(!/<f[ >]/.test(sheet));assert(sheet.includes('t="inlineStr"'));assert(sheet.includes('autoFilter'));assert(sheet.includes('_x005F_x0041_'));
});
test('invalid input fails closed',async()=>{
 const x=specs();x[0][2][0].value='bad\u0000';await assert.rejects(writeResearchWorkbook(x),/xlsx_invalid_xml_character/);
 await assert.rejects(writeResearchWorkbook([]),/xlsx_invalid_sheets/);
});

test('single assessment worksheet preserves labels and width',async()=>{const wb=new ExcelJS.Workbook();await wb.xlsx.load(await writeResearchWorkbook([['AI Assessment',['date','odds'],[{date:'2026-12-10',odds:2.5}],{labels:{date:'Date',odds:'Odds'},widths:{date:14,odds:10}}]]));assert.equal(wb.worksheets.length,1);const s=wb.worksheets[0];assert.equal(s.getCell('A1').value,'Date');assert.equal(s.getCell('B2').value,2.5);assert.equal(s.getColumn(1).width,14);});

import {createValueReportSheet} from './write-research-workbook.js';
test('formatted Value Report write-only layout preserves merges, title, formats, blank rows and frozen pane',async()=>{
 const s=createValueReportSheet();s.getColumn(1).width=22;s.getColumn(1).alignment={horizontal:'left'};s.views=[{state:'frozen',ySplit:2}];
 s.mergeCells(1,1,1,4);s.getCell(1,1).value='Value Picks';s.getCell(1,1).font={bold:true,size:14};s.getRow(1).height=22;
 const h=s.addRow(['Team','Score','Win %','Odds']);h.font={bold:true};h.alignment={horizontal:'center'};
 const r=s.addRow(['Ελλάδα',.1234,.75,2.5]);r.getCell(2).numFmt='0.000';r.getCell(3).numFmt='0.00%';r.getCell(4).numFmt='0.00';
 s.addRow([]);const note=s.addRow(['Scope note']);s.mergeCells(note.number,1,note.number,4);note.getCell(1).alignment={wrapText:true};note.height=30;
 const wb=new ExcelJS.Workbook();await wb.xlsx.load(await s.toBuffer());const sh=wb.getWorksheet('Value Report');
 assert.equal(sh.getCell('A1').value,'Value Picks');assert.equal(sh.getCell('A1').font.size,14);assert.equal(sh.getCell('D1').master.address,'A1');assert.equal(sh.getRow(1).height,22);
 assert.equal(sh.getCell('A2').font.bold,true);assert.equal(sh.getCell('B3').value,.1234);assert.equal(sh.getCell('B3').numFmt,'0.000');assert.equal(sh.getCell('C3').numFmt,'0.00%');assert.equal(sh.getCell('D3').numFmt,'0.00');assert.equal(sh.getCell('A5').value,'Scope note');assert.equal(sh.getCell('A5').alignment.wrapText,true);assert.equal(sh.views[0].ySplit,2);assert.equal(sh.getColumn(1).width,22);
});
