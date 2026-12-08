// Best-effort notification after durable report insertion. Never block report storage,
// never include raw payloads, secrets, paths, user IDs, or arbitrary report text.
const TYPES=new Set(['guard_health','security_event','daily_scan','weekly_scan','targeted_scan','change_scan'])
export function createSecurityReportAlerts({enabled=false,send,clock=Date.now,cooldownMs=15*60000}={}) {
  if(typeof send!=='function'||!Number.isSafeInteger(cooldownMs)||cooldownMs<60000)throw new TypeError('Alert dependencies required')
  let active=null,nextAt=0,sent=0,failed=0,suppressed=0,pendingSuppressed=0
  function notify(report){
    if(!enabled||!TYPES.has(report?.type)||!(/^[a-f0-9]{64}$/.test(report?.id??'')))return false
    if(report.status!=='critical'&&!report.findings?.some(f=>f.severity==='critical'))return false
    const now=clock()
    if(active||now<nextAt){suppressed++;pendingSuppressed++;return false}
    const additional=pendingSuppressed;pendingSuppressed=0;nextAt=now+cooldownMs
    const message=`<b>Shadow Security — Critical report</b>\nType: ${report.type}\nReport ID: <code>${report.id}</code>\n${additional?`Additional critical reports suppressed: ${additional}\n`:''}Open Admin → Security Center → Security Reports to review. No automatic fix was performed.`
    active=Promise.resolve().then(()=>send(message)).then(result=>{if(result?.ok===true)sent++;else{failed++;pendingSuppressed+=additional+1}}).catch(()=>{failed++;pendingSuppressed+=additional+1}).finally(()=>{active=null})
    return true
  }
  return Object.freeze({notify,snapshot:()=>({enabled,active:!!active,sent,failed,suppressed,pendingSuppressed}),async settle(){if(active)await active}})
}
