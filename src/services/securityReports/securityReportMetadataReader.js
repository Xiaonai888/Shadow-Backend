// Only the existing trusted Backend service-role client may call this fixed RPC.
// No network activity at import time, no query of application records.
export function createSecurityReportMetadataReader(db) {
  if (typeof db?.rpc !== 'function') throw new TypeError('Database client required')
  return async function read({signal}={}) {
    signal?.throwIfAborted()
    const query=db.rpc('shadow_security_report_metadata_v1')
    if(typeof query?.abortSignal!=='function') throw new Error('Metadata request cancellation unavailable')
    const local=AbortSignal.timeout(10000)
    const {data,error}=await query.abortSignal(signal?AbortSignal.any([signal,local]):local)
    signal?.throwIfAborted();local.throwIfAborted()
    if(error||!data) throw new Error('Security metadata unavailable')
    return data
  }
}
