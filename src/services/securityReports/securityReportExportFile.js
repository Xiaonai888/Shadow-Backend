import { mkdtemp,writeFile,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { buildSecurityArchive,buildSecurityWorkbook } from './securityReportExportArchive.js'
import { EXPORT_POLICY as P,EXPORT_TYPES,exportError,exportCheckpoint } from './securityReportExportPolicy.js'
const hash=b=>createHash('sha256').update(b).digest('hex')
export async function prepareSecurityReportExport({format,data,signal,checkpoint=()=>{}}={}){
  if(!Object.hasOwn(EXPORT_TYPES,format))throw new TypeError('Invalid export format')
  exportCheckpoint(signal);await checkpoint();exportCheckpoint(signal)
  const workbook=buildSecurityWorkbook(data)
  let bytes=workbook
  if(format==='zip'){
    const entries=[['README.txt',`Shadow Security Reports\n${data.coverage}\nTimes: UTC. Free text, credentials, personal identifiers and raw event payloads are excluded.\n`],['Security-Summary.xlsx',workbook],['scan-results.json',JSON.stringify(data.reports)],['security-findings.json',JSON.stringify(data.findings)]]
    const manifest={version:1,generated_at:data.generated_at,scope:data.scope,report_count:data.reports.length,finding_count:data.findings.length,coverage:data.coverage,files:entries.map(([name,v])=>({name,sha256:hash(v)}))}
    bytes=buildSecurityArchive([...entries,['manifest.json',JSON.stringify(manifest,null,2)]])
  }
  if(bytes.length>P.maxBytes)throw exportError('SECURITY_EXPORT_TOO_LARGE','Export exceeds download limit')
  exportCheckpoint(signal);await checkpoint();exportCheckpoint(signal)
  const directory=await mkdtemp(join(tmpdir(),'shadow-security-export-')),path=join(directory,'report')
  const cleanup=()=>rm(directory,{recursive:true,force:true})
  try{await writeFile(path,bytes,{flag:'wx',mode:0o600,signal});exportCheckpoint(signal);return {path,size:bytes.length,contentType:EXPORT_TYPES[format],cleanup}}
  catch(error){await cleanup().catch(()=>{});throw error}
}
