// Batch 08: dormant runtime. Constructor has NO I/O or scheduled tasks.
// Reads are bounded by Batch 04 snapshots, writes only from explicit requests.
import { createDailySnapshotService } from './dailySnapshot.service.js'
import { createGrowthReportService } from './growthReport.service.js'
import { createReaderRetentionService } from './readerRetention.service.js'
import { createGrowthActionCenter } from './actionCenter.service.js'
import { exportGrowthReport } from './growthReportExport.js'
import { mergeSavedAdvisor } from './growthSavedAdvisor.js'
import { createSavedAdvisorReader } from './growthSavedAdvisorRead.js'
import { shiftDay, yesterday, cambodiaDay } from './growthConfig.js'
import { summarizeDays } from './reportPeriods.js'
import { growthError, checkedGrowthQuery } from './dailySnapshot.service.js'

const MEMORY_TABLE='shadow_growth_problem_memory'
const MEMORY_FIELDS='problem_key,first_seen,last_seen,evidence,status,verified_solution'
const ACTION_TABLE='shadow_growth_action_center'
const ACTION_EVIDENCE_FIELDS='work_started_at,work_completed_at,status,problem_key'
const METRICS=new Set(['active_readers','registrations','new_readers','returning_readers','recovered_readers'])

function sample(rows, metric, start, end) {
  const filtered=rows.snapshots.filter(r=>r.date>=start&&r.date<=end)
  const aggregate=summarizeDays(filtered,7)[metric]
  return {start,end,observed_days:aggregate.observed_days,expected_days:7,mean:aggregate.mean}
}
export function createGrowthApiRuntime({db,clock=Date.now,services={},env=process.env}={}) {
  if (!services.snapshots && (typeof db?.from!=='function'||typeof db?.rpc!=='function'))
    throw new TypeError('GROWTH_DB_REQUIRED')
  const snapshots=services.snapshots??createDailySnapshotService({db,clock})
  const reports=services.reports??createGrowthReportService({snapshots,clock})
  const retention=services.retention??(db?createReaderRetentionService({db,clock}):null)

  // Batch 07 requires a trusted evidence reader. Never accept arbitrary numeric
  // baseline/after values from HTTP requests. Exactly two bounded 7-day reads.
  async function evidenceReader({id,problem_key,metric}) {
    if (!db || !METRICS.has(metric)) throw growthError('GROWTH_EVIDENCE_READER_REQUIRED','verification')
    const controller=new AbortController()
    const timeout=setTimeout(()=>controller.abort(),15000)
    timeout.unref?.()
    let row
    try {
      row=await checkedGrowthQuery(db.from(ACTION_TABLE).select(ACTION_EVIDENCE_FIELDS)
        .eq('action_id',id).limit(1).maybeSingle(),'verification',controller.signal)
    } finally {clearTimeout(timeout)}
    if (!row || row.status!=='awaiting_verification' || row.problem_key!==problem_key)
      throw growthError('GROWTH_ACTION_STATE_CONFLICT','verification')
    const started=Date.parse(row.work_started_at),completed=Date.parse(row.work_completed_at)
    if (!Number.isFinite(started)||!Number.isFinite(completed)||completed<started)
      throw growthError('GROWTH_VERIFICATION_NOT_READY','verification')
    const baselineEnd=shiftDay(cambodiaDay(started),-1)
    const baselineStart=shiftDay(baselineEnd,-6)
    const afterEnd=yesterday(clock())
    const afterStart=shiftDay(afterEnd,-6)
    if (afterStart<=cambodiaDay(completed) || baselineEnd>=afterStart)
      throw growthError('GROWTH_VERIFICATION_NOT_READY','verification')
    // Sequential: snapshot service has one guarded read in flight.
    const beforeRows=await snapshots.list({days:7,end:baselineEnd})
    const afterRows=await snapshots.list({days:7,end:afterEnd})
    return {baseline:sample(beforeRows,metric,baselineStart,baselineEnd),
      after:sample(afterRows,metric,afterStart,afterEnd)}
  }
  const actions=services.actions??createGrowthActionCenter({db,evidenceReader})
  const savedReader=services.savedAdvisorReader??(env.SHADOW_GROWTH_AI_ENABLED==='true'&&db?createSavedAdvisorReader({db,clock}):null)
  async function report(period,end) { return reports.report(period,end) }
  async function advisor(period,end) {
    const value=await report(period,end)
    let row=null, unavailable=false
    if(savedReader&&value.period==='daily'&&value.status==='observed'&&value.diagnosis?.issues?.length){
      try{row=await savedReader(value.end)}catch{unavailable=true}
    }
    const merged=mergeSavedAdvisor(value,row)
    return {report:value,...merged,...(unavailable?{advisor_status:'storage_unavailable'}:{})}
  }
  async function propose({period,issue_id,kind,summary}) {
    const value=await report(period,yesterday(clock()))
    const issue=value?.diagnosis?.issues?.find(item=>item.id===issue_id)
    if (!issue) throw growthError('GROWTH_ISSUE_NOT_OBSERVED','action_proposal')
    if (value.status!=='observed') throw growthError('GROWTH_REPORT_INCOMPLETE','action_proposal')
    return actions.propose({issue,period,kind,summary})
  }
  async function memory(limit=30) {
    if (!Number.isInteger(limit)||limit<1||limit>30) throw growthError('GROWTH_INVALID_LIMIT','problem_memory')
    if (typeof db?.from!=='function') throw growthError('GROWTH_DB_REQUIRED','problem_memory')
    const controller=new AbortController()
    const timeout=setTimeout(()=>controller.abort(),15000)
    timeout.unref?.()
    try {
      let req=db.from(MEMORY_TABLE).select(MEMORY_FIELDS)
        .order('last_seen',{ascending:false}).order('problem_key',{ascending:true}).limit(limit)
      const result=await checkedGrowthQuery(req,'problem_memory',controller.signal)
      if (!Array.isArray(result)||result.length>limit) throw growthError('GROWTH_INVALID_MEMORY_RESPONSE','problem_memory')
      return result.map(row=>({problem_key:row.problem_key,first_seen:row.first_seen,
        last_seen:row.last_seen,status:row.status,evidence:row.evidence,
        verified_solution:row.verified_solution}))
    } finally {clearTimeout(timeout)}
  }
  return Object.freeze({report,advisor,propose,actions,retention,memory,
    exportReport:exportGrowthReport, evidenceReader})
}
