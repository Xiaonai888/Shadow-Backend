import {createHash} from 'node:crypto'
import {retentionFor,timestamp} from './reportPolicy.js'
import {RUNS_TABLE} from './reportStorageContract.js'

const OFFSET=7*3600000
const TYPES=['daily_scan','weekly_scan','targeted_scan','change_scan']
const GROUPS={successful:['passed','completed'],warning:['warning'],critical:['critical'],incomplete:['failed','partial','skipped','deferred','unknown']}
// Summarize only stored scans in the preceding Cambodia calendar month.
// Exclude health and event rows: their shorter retention makes monthly totals unreliable.
export function previousSecurityReportMonth(now=Date.now()) {
  const local=new Date(now+OFFSET)
  const year=local.getUTCFullYear(),month=local.getUTCMonth()
  const start=Date.UTC(year,month-1,1)-OFFSET,end=Date.UTC(year,month,1)-OFFSET
  const key=new Date(start+OFFSET).toISOString().slice(0,7)
  return {key,start,end,id:createHash('sha256').update(`security-monthly:v1:${key}`).digest('hex')}
}
export function createSecurityReportMonthlySummary({db,repository,canScan,clock=Date.now}={}) {
  if(typeof db?.from!=='function'||typeof repository?.store!=='function'||typeof canScan!=='function')throw new TypeError('Monthly report dependencies required')
  let active=null,completed=null,lastStatus='idle',failures=0
  async function query(q,signal) {
    if(typeof q?.abortSignal!=='function')throw new Error('Monthly query timeout unavailable')
    const result=await q.abortSignal(signal);signal.throwIfAborted()
    if(!result||result.error)throw new Error('Monthly query failed')
    return result
  }
  async function run(){
    const now=clock(),period=previousSecurityReportMonth(now)
    if(completed===period.key)return 'completed'
    if(await canScan()!==true)return 'deferred'
    const signal=AbortSignal.timeout(15000)
    const existing=await query(db.from(RUNS_TABLE).select('id').eq('id',period.id).limit(1),signal)
    if(!Array.isArray(existing.data))throw new Error('Invalid monthly lookup')
    if(existing.data.some(x=>x.id===period.id)){completed=period.key;return 'completed'}
    const counts={}
    for(const [group,statuses] of Object.entries(GROUPS)){
      if(await canScan()!==true)return 'deferred'
      const result=await query(db.from(RUNS_TABLE).select('id',{count:'exact',head:true}).in('type',TYPES).in('status',statuses).gte('finished_at',timestamp(period.start)).lt('finished_at',timestamp(period.end)),signal)
      if(!Number.isSafeInteger(result.count)||result.count<0)throw new Error('Invalid monthly count')
      counts[group]=result.count
    }
    if(await canScan()!==true)return 'deferred'
    signal.throwIfAborted()
    const total=Object.values(counts).reduce((a,b)=>a+b,0)
    if(!Number.isSafeInteger(total))throw new Error('Invalid monthly total')
    // A summary is informational, not an additional scanner or a duplicate finding.
    // Missing scans cannot be inferred from these counts, so never report "passed".
    const status=total===0||counts.incomplete?'partial':'completed'
    const finished=clock()
    const report={id:period.id,title:`Monthly Security Summary — ${period.key}`,type:'monthly_summary',source:'security_supervisor',status,startedAt:timestamp(now),finishedAt:timestamp(finished),findingsCount:0,findings:[],summary:`Cambodia calendar month ${period.key}. Stored scan runs: ${total}; passed/completed: ${counts.successful}; warning: ${counts.warning}; critical: ${counts.critical}; incomplete/failed: ${counts.incomplete}. Counts are recorded runs, not unique vulnerabilities or proof of complete coverage. Missing runs are not counted. Guard health and event records are excluded because of shorter retention. Review original reports for findings.`,...retentionFor({status,type:'monthly_summary',finishedAtMs:finished})}
    const saved=await repository.store(report)
    if(saved?.id!==period.id||typeof saved.inserted!=='boolean')throw new Error('Monthly write failed')
    completed=period.key;return 'completed'
  }
  return Object.freeze({runOnce(){if(active)return active;active=Promise.resolve().then(run).then(s=>(lastStatus=s)).catch(()=>{failures++;return lastStatus='failed'}).finally(()=>{active=null});return active},snapshot:()=>({completed,lastStatus,failures})})
}
