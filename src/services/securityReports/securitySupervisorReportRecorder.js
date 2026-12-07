import {buildGuardHealthReport} from './securityReportBuilder.js'
const SLOT_MS=30*60*1000
// Sample the existing Supervisor result, not another guard health check.
export function createSupervisorReportRecorder({getSecuritySupervisorSnapshot,queue,clock=Date.now}={}) {
  if(typeof getSecuritySupervisorSnapshot!=='function'||typeof queue?.enqueue!=='function') throw new TypeError('Invalid Supervisor recorder configuration')
  let lastSlot=null,errors=0,lastAcceptedAt=null
  function recordDue() {
    try {
      const now=clock()
      const slot=new Date(Math.floor(now/SLOT_MS)*SLOT_MS).toISOString().slice(0,16)+'Z'
      if(lastSlot===slot) return false
      const snapshot=getSecuritySupervisorSnapshot()
      // Don't persist an incomplete startup snapshot just because the process restarted.
      if(snapshot?.last_check?.startup_grace===true) return false
      const report=buildGuardHealthReport({snapshot,slot,now})
      if(!queue.enqueue(report)) return false
      lastSlot=slot;lastAcceptedAt=now;return true
    } catch {errors++;return false}
  }
  return Object.freeze({recordDue,snapshot:()=>({lastSlot,lastAcceptedAt,errors})})
}
