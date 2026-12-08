import { EXPORT_POLICY as P,exportError } from './securityReportExportPolicy.js'
// Small, bounded ZIP (stored entries, no compression, no untrusted paths).
// OOXML requires nested paths, which the existing flat Resource Cost writer rejects.
const CRC=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0})
function crc32(data){let c=0xffffffff;for(const byte of data)c=CRC[(c^byte)&255]^(c>>>8);return (c^0xffffffff)>>>0}
export function buildSecurityArchive(entries){
  if(!Array.isArray(entries)||!entries.length||entries.length>16)throw new TypeError('Invalid archive entries')
  const local=[],central=[],seen=new Set();let offset=0,centralSize=0
  for(const [name,value] of entries){
    if(typeof name!=='string'||!/^[A-Za-z0-9_\[\].-]+(?:\/[A-Za-z0-9_\[\].-]+)*$/.test(name)||name.length>120||name.split('/').some(x=>x==='.'||x==='..')||seen.has(name))throw new TypeError('Invalid archive path')
    seen.add(name);const filename=Buffer.from(name),bytes=Buffer.isBuffer(value)?value:Buffer.from(value,'utf8')
    if(offset+centralSize+bytes.length+filename.length*2+98>P.maxArchiveBytes)throw exportError('SECURITY_EXPORT_TOO_LARGE','Security export exceeds archive limit')
    const crc=crc32(bytes),h=Buffer.alloc(30),c=Buffer.alloc(46)
    h.writeUInt32LE(0x04034b50);h.writeUInt16LE(20,4);h.writeUInt16LE(33,12);h.writeUInt32LE(crc,14);h.writeUInt32LE(bytes.length,18);h.writeUInt32LE(bytes.length,22);h.writeUInt16LE(filename.length,26)
    c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(33,14);c.writeUInt32LE(crc,16);c.writeUInt32LE(bytes.length,20);c.writeUInt32LE(bytes.length,24);c.writeUInt16LE(filename.length,28);c.writeUInt32LE(offset,42)
    local.push(h,filename,bytes);central.push(c,filename);offset+=h.length+filename.length+bytes.length;centralSize+=c.length+filename.length
  }
  const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(centralSize,12);end.writeUInt32LE(offset,16)
  return Buffer.concat([...local,...central,end],offset+centralSize+22)
}
const NS='http://schemas.openxmlformats.org/spreadsheetml/2006/main',REL='http://schemas.openxmlformats.org/officeDocument/2006/relationships',PKG='http://schemas.openxmlformats.org/package/2006/relationships'
const xml=s=>String(s??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[x]))
const header='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
function sheet(rows){return header+`<worksheet xmlns="${NS}"><sheetData>`+rows.map((row,i)=>`<row r="${i+1}">`+row.map((v,j)=>{const r=String.fromCharCode(65+j)+(i+1);return typeof v==='number'?`<c r="${r}"><v>${v}</v></c>`:`<c r="${r}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`}).join('')+'</row>').join('')+'</sheetData></worksheet>'}
const RUN=['id','type','source','status','started_at','finished_at','findings_count','expires_at','retention_held'],FIND=['id','report_id','severity','source','resolution','first_seen_at','last_seen_at','occurrences']
function rows(items,columns){return [columns,...items.map(x=>columns.map(k=>x[k]))]}
export function buildSecurityWorkbook(data){
  if(data.reports.length>P.maxReports||data.findings.length>P.maxFindings)throw new RangeError('Too many export rows')
  const sheets=[['Summary',[['Field','Value'],['Generated (UTC)',data.generated_at],['From (UTC)',data.from??'Single report'],['Until (UTC)',data.until],['Report count',data.reports.length],['Finding count',data.findings.length],['Unresolved findings',data.findings.filter(f=>f.resolution!=='resolved').length],['Coverage',data.coverage]]],['Scan History',rows(data.reports,RUN)],['Findings',rows(data.findings,FIND)]]
  return buildSecurityArchive([
    ['[Content_Types].xml',header+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'+sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')+'</Types>'],
    ['_rels/.rels',header+`<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml',header+`<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets>`+sheets.map(([name],i)=>`<sheet name="${xml(name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')+'</sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels',header+`<Relationships xmlns="${PKG}">`+sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="${REL}/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')+'</Relationships>'],
    ...sheets.map(([,r],i)=>[`xl/worksheets/sheet${i+1}.xml`,sheet(r)])
  ])
}
