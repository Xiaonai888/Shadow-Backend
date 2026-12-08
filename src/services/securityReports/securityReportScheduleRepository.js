import {encodeStoredReport} from './reportStorageContract.js'
export const CLAIM_RPC='shadow_claim_security_daily_scan_v1'
export const FINISH_RPC='shadow_finish_security_daily_scan_v1'
// Supabase service-role client is injected by trusted backend runtime only.
export function createSecurityReportScheduleRepository(db) {
  if(typeof db?.rpc!=='function') throw new TypeError('Schedule database required')
  async function call(name,args) {
    const query=db.rpc(name,args)
    if(typeof query?.abortSignal!=='function') throw new Error('Schedule RPC timeout support required')
    const {data,error}=await query.abortSignal(AbortSignal.timeout(10_000))
    if(error) throw new Error('Security report schedule unavailable')
    return data
  }
  return Object.freeze({
    async claim({localDay,dueAt,token}) {
      const result=await call(CLAIM_RPC,{p_day:localDay,p_due:dueAt,p_token:token})
      if(!['claimed','completed','busy'].includes(result)) throw new Error('Invalid schedule claim result')
      return result
    },
    async finish({localDay,token,report}) {
      const result=await call(FINISH_RPC,{p_day:localDay,p_token:token,...encodeStoredReport(report)})
      if(typeof result!=='boolean') throw new Error('Invalid schedule completion result')
      return result
    },
  })
}
