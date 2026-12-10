import JSZip from 'jszip';
const xml=s=>String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g,()=>{throw Error('xlsx_invalid_xml_character');}).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
const col=n=>{let s='';for(;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s;};
const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main',rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships',pkg='http://schemas.openxmlformats.org/package/2006/relationships';
const doc=s=>'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+s;
function cell(v,r,c,style){
 const ref=col(c)+r,attr=' r="'+ref+'"'+(style?' s="'+style+'"':'');
 if(v==null)return '<c'+attr+'/>';
 if(typeof v==='number'){if(!Number.isFinite(v))throw Error('xlsx_invalid_number');return '<c'+attr+'><v>'+v+'</v></c>';}
 if(typeof v==='boolean')return '<c'+attr+' t="b"><v>'+(v?1:0)+'</v></c>';
 if(typeof v!=='string'||v.length>32767)throw Error('xlsx_invalid_text');
 // Excel interprets _xHHHH_ escape sequences even in inline strings.
 const escaped=v.replace(/_x[0-9a-fA-F]{4}_/g,m=>'_x005F_'+m.slice(1));
 return '<c'+attr+' t="inlineStr"><is><t xml:space="preserve">'+xml(escaped).replaceAll('\r','&#13;')+'</t></is></c>';
}
/** Write-only OOXML. No external links, formulas, macros, template parsing,
 * file-system writes or extraction of arbitrary ZIP inputs. */
export async function writeResearchWorkbook(specs){
 if(!Array.isArray(specs)||![1,4].includes(specs.length))throw Error('xlsx_invalid_sheets');
 const zip=new JSZip();
 zip.file('[Content_Types].xml',doc('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'+specs.map((_,i)=>'<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('')+'</Types>'));
 zip.file('_rels/.rels',doc('<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>'));
 zip.file('xl/workbook.xml',doc('<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets>'+specs.map(([name],i)=>'<sheet name="'+xml(name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')+'</sheets></workbook>'));
 zip.file('xl/_rels/workbook.xml.rels',doc('<Relationships xmlns="'+pkg+'">'+specs.map((_,i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+rel+'/worksheet" Target="worksheets/sheet'+(i+1)+'.xml"/>').join('')+'<Relationship Id="rId'+(specs.length+1)+'" Type="'+rel+'/styles" Target="styles.xml"/></Relationships>'));
 zip.file('xl/styles.xml',doc('<styleSheet xmlns="'+ns+'"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF243B53"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'));
 let total=0;
 for(const [i,[name,keys,rows,options={}]] of specs.entries()){
  if(!Array.isArray(keys)||!keys.length||keys.length>16384||!Array.isArray(rows)||rows.length>1048575)throw Error('xlsx_sheet_limit');
  const end=col(keys.length),width=k=>options.widths?.[k]??(k.endsWith('Signature')?28:k==='finalResultProvenance'?44:k==='canonicalMatchId'?30:19);
  const header='<row r="1">'+keys.map((k,j)=>cell(options.labels?.[k]??k,1,j+1,1)).join('')+'</row>';
  const data=rows.map((row,j)=>{const r=j+2;return '<row r="'+r+'">'+keys.map((k,c)=>cell(row[k],r,c+1,k==='hitRate'?2:0)).join('')+'</row>';}).join('');
  const sheet=doc('<worksheet xmlns="'+ns+'"><dimension ref="A1:'+end+(rows.length+1)+'"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>'+keys.map((k,j)=>'<col min="'+(j+1)+'" max="'+(j+1)+'" width="'+width(k)+'" customWidth="1"/>').join('')+'</cols><sheetData>'+header+data+'</sheetData><autoFilter ref="A1:'+end+'1"/></worksheet>');
  total+=Buffer.byteLength(sheet);if(total>128*1024*1024)throw Error('xlsx_total_limit');
  zip.file('xl/worksheets/sheet'+(i+1)+'.xml',sheet);
 }
 return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE',compressionOptions:{level:6}});
}
