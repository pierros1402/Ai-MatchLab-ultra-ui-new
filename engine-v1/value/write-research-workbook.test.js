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
