import {externalScanPolicy,externalScanError} from './securityReportExternalPolicy.js'
import {verifyExternalScan} from './securityReportExternalAuth.js'
import {parseExternalScan} from './securityReportExternalContract.js'
import {buildExternalScanReport} from './securityReportExternalBuilder.js'
import {createSecurityReportBoundedWriter} from './securityReportBoundedWriter.js'
// Future machine-to-machine route must apply an IP limiter, raw-body size limit,
// HTTPS, no-store, and exact header validation before calling this service.
// No automatic startup, publishing to Control Plane, or database mutation beyond storing a report.
export function createSecurityReportExternalIngest({db,repository,env={},clock=Date.now}={}){
  const policy=externalScanPolicy(env)
  const writer=repository??(policy.enabled?createSecurityReportBoundedWriter(db):null)
  if(policy.enabled&&typeof writer?.store!=='function')throw new TypeError('External scan writer required')
  let active=0
  async function ingest({repo,timestamp,signature,rawBody}={}){
    const now=clock()
    verifyExternalScan({policy,repo,timestamp,signature,rawBody,now})
    const p=parseExternalScan(rawBody,{repo,now})
    if(active>=1)throw externalScanError('EXTERNAL_SCAN_BUSY',503)
    active++
    try{
      const report=buildExternalScanReport(p)
      const result=await writer.store(report)
      if(result?.id!==report.id||typeof result?.inserted!=='boolean')throw new Error('Invalid storage result')
      return {id:report.id,inserted:result.inserted,status:report.status}
    }catch{throw externalScanError('EXTERNAL_SCAN_STORAGE_FAILED',503)}finally{active--}
  }
  return Object.freeze({enabled:policy.enabled,ingest})
}
