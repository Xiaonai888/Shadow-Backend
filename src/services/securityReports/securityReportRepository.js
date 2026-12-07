import { STORE_RPC, encodeStoredReport } from './reportStorageContract.js'
// Dependency injection keeps import side-effect free. Production caller supplies existing service-role Supabase client.
export function createSecurityReportRepository(db) {
  if (typeof db?.rpc !== 'function') throw new TypeError('Security report database client required')
  return Object.freeze({
    async store(report) {
      const payload=encodeStoredReport(report)
      const {data,error}=await db.rpc(STORE_RPC,payload)
      if (error || typeof data!=='boolean') throw Object.assign(new Error('Security report storage unavailable'),{code:'SECURITY_REPORT_STORAGE_FAILED'})
      return {id:payload.p_report.id,inserted:data}
    },
  })
}
