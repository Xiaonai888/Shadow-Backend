import {createSecurityReportRepository} from './securityReportRepository.js'
import {STORE_RPC} from './reportStorageContract.js'
// Keep original validation and idempotent SQL contract; cap each queue write.
export function createSecurityReportBoundedWriter(db,{timeoutMs=5000}={}) {
  if(typeof db?.rpc!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>10000)throw new TypeError('Invalid report writer configuration')
  return createSecurityReportRepository({async rpc(name,args){
    if(name!==STORE_RPC)throw new TypeError('Unsupported report write')
    const signal=AbortSignal.timeout(timeoutMs)
    try {
      const q=db.rpc(name,args)
      if(typeof q?.abortSignal!=='function')throw new Error('Cancellation unavailable')
      const result=await q.abortSignal(signal);signal.throwIfAborted();return result
    } catch {throw Object.assign(new Error('Security report write unavailable'),{code:'SECURITY_REPORT_STORAGE_FAILED'})}
  }})
}
