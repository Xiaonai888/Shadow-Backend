import {dailyScanWindow} from './securityReportSchedulePolicy.js'
// Only server-side configuration. No environment reads at import time.
export function securityReportRuntimePolicy(env={}) {
  const minute=env.SHADOW_SECURITY_REPORT_DAILY_MINUTE
  const dailyMinute=minute===undefined?180:/^\d{1,4}$/.test(minute)?Number(minute):NaN
  if(!Number.isInteger(dailyMinute)||dailyMinute<0||dailyMinute>=1440)throw new TypeError('Invalid security report daily minute')
  return Object.freeze({enabled:env.SHADOW_SECURITY_REPORTS_ENABLED==='true',dailyMinute,cleanupMinute:225,maintenanceIntervalMs:60000,cleanupRetryMs:300000,maxCleanupAttempts:3,exportCleanupIntervalMs:300000})
}
export function securityReportCleanupWindow(now,minute=225){return dailyScanWindow(now,minute)}
