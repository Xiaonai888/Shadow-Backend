import {createHash,randomUUID} from 'node:crypto'
import {dailyScanWindow,DAILY_SCAN_MINUTE} from './securityReportSchedulePolicy.js'
import {retentionFor,timestamp} from './reportPolicy.js'
import {encodeStoredReport} from './reportStorageContract.js'
const hash=v=>createHash('sha256').update(v).digest('hex')
const RESULT_STATES=new Set(['passed','completed','warning','critical','failed','partial','skipped','deferred','unknown'])
// Only trusted internal collector may supply results. No default successful scan.
function buildReport(localDay,started,finished,result) {
  if(!RESULT_STATES.has(result?.status)||typeof result.summary!=='string'||!Array.isArray(result.issues)||result.issues.length>100) throw new TypeError('Invalid scan result')
  const id=hash('daily-scan:'+localDay), at=timestamp(finished)
  const findings=result.issues.map(i=>({id:hash(id+':'+i.key),title:i.title,severity:i.severity,source:i.source,resolution:'pending',firstSeenAt:at,lastSeenAt:at,occurrences:1,description:i.description,recommendedAction:i.recommendedAction}))
  if(result.issues.some(i=>typeof i.key!=='string'||!i.key)||new Set(findings.map(i=>i.id)).size!==findings.length) throw new TypeError('Invalid scan finding keys')
  return {id,title:'Daily Security Scan',type:'daily_scan',source:'security_supervisor',status:result.status,startedAt:timestamp(started),finishedAt:at,summary:result.summary,findingsCount:findings.length,findings,...retentionFor({status:result.status,type:'daily_scan',finishedAtMs:finished,hasUnresolved:findings.length>0})}
}
// Explicitly started later; no code or network scanner runs inside this module.
// No backfill storm: only today's slot is eligible, prior missing days are not silently passed.
export function createSecurityReportDailyScheduler({repository,collect,canScan,clock=Date.now,minute=DAILY_SCAN_MINUTE,intervalMs=60000,enabled=false}={}) {
  if(typeof repository?.claim!=='function'||typeof repository?.finish!=='function'||typeof collect!=='function'||typeof canScan!=='function'||!Number.isInteger(intervalMs)||intervalMs<60000||intervalMs>300000) throw new TypeError('Invalid daily scheduler configuration')
  dailyScanWindow(clock(),minute)
  let started=false,timer=null,active=null,completedDay=null,lastStatus='idle',lastAttemptAt=null,errors=0,retryAt=0
  async function run() {
    if(!started) return 'disabled'
    const slot=dailyScanWindow(clock(),minute)
    if(!slot.due||completedDay===slot.localDay) return 'idle'
    if(clock()<retryAt) return lastStatus
    if(await canScan()!==true){retryAt=clock()+300000;lastStatus='deferred';return lastStatus}
    if(!started) return 'disabled'
    lastAttemptAt=clock()
    const token=randomUUID(), claim=await repository.claim({...slot,token})
    if(claim==='completed'){completedDay=slot.localDay;lastStatus='completed';return lastStatus}
    if(claim!=='claimed'){retryAt=clock()+300000;lastStatus='busy';return lastStatus}
    if(!started) return 'disabled' // lease expires; do not mark success
    const start=clock(), signal=AbortSignal.timeout(45000)
    let result
    try {
      if(await canScan()!==true) {retryAt=clock()+300000;lastStatus='deferred';return lastStatus} // lease expires before retry
      result=await collect({localDay:slot.localDay,signal})
      signal.throwIfAborted()
    } catch {result={status:'failed',summary:'Daily security check failed or exceeded its time budget.',issues:[]}}
    if(!started) return 'disabled'
    let report
    try {report=buildReport(slot.localDay,start,clock(),result);encodeStoredReport(report)} catch {report=buildReport(slot.localDay,start,clock(),{status:'failed',summary:'Daily security check returned invalid results.',issues:[]})}
    if(!await repository.finish({localDay:slot.localDay,token,report})){retryAt=clock()+300000;lastStatus='lease_lost';return lastStatus}
    completedDay=slot.localDay;lastStatus=report.status;return lastStatus
  }
  function tick(){if(active)return active;active=Promise.resolve().then(run).catch(()=>{errors++;retryAt=clock()+300000;lastStatus='error';return lastStatus}).finally(()=>{active=null});return active}
  function start(){if(enabled!==true||started||active)return false;started=true;timer=setInterval(()=>{void tick()},intervalMs);timer.unref?.();void tick();return true}
  async function stop(){started=false;if(timer)clearInterval(timer);timer=null;if(active)await active}
  return Object.freeze({start,stop,tick,snapshot:()=>({started,completedDay,lastStatus,lastAttemptAt,errors,nextScheduledAt:dailyScanWindow(clock(),minute).nextScheduledAt})})
}
