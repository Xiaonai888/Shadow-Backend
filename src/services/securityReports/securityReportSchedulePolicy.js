// Local schedule uses Cambodia UTC+07:00 (no daylight saving). No timers or I/O here.
const OFFSET=7*3600000, DAY=86400000
export const DAILY_SCAN_MINUTE=180
export function dailyScanWindow(now=Date.now(),minute=DAILY_SCAN_MINUTE) {
  if(!Number.isSafeInteger(now)||now<=0||!Number.isInteger(minute)||minute<0||minute>=1440) throw new TypeError('Invalid daily scan schedule')
  const local=new Date(now+OFFSET), localDay=local.toISOString().slice(0,10)
  const dueMs=Math.floor((now+OFFSET)/DAY)*DAY-OFFSET+minute*60000
  return {localDay,dueAt:new Date(dueMs).toISOString(),due:now>=dueMs,nextScheduledAt:new Date(now>=dueMs?dueMs+DAY:dueMs).toISOString()}
}
// Inject existing evaluateHeavyJobAdmission; use its thresholds, not competing ones.
// Estimates are provisional for bounded metadata-only work, not media or external scans.
export function createSecurityReportAdmission(evaluateHeavyJobAdmission) {
  if(typeof evaluateHeavyJobAdmission!=='function') throw new TypeError('Memory Guard required')
  function check(kind) {
    try {
      const s=evaluateHeavyJobAdmission({jobType:'security_report_'+kind,estimatedJobMb:kind==='flush'?4:8})
      if(s?.allowed!==true||s.blocked!==false||s.critical!==false||s.emergency!==false) return false
      if(kind==='daily' && (s.warning!==false||s.active_manga_upload!==false)) return false
      return true
    } catch {return false}
  }
  return Object.freeze({canFlush:()=>check('flush'),canScan:()=>check('daily')})
}
