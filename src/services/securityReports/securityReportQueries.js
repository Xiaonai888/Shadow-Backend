import { RUNS_TABLE,FINDINGS_TABLE,RUN_COLUMNS,DETAIL_COLUMNS,FINDING_COLUMNS,parseReportFilters,parseFindingPage,validateReportId,mapRun,mapFinding } from './reportStorageContract.js'
const SCANS=['daily_scan','weekly_scan','targeted_scan','change_scan']
const SCAN_FINISHED=['passed','completed','warning','critical']
function checked(result) {if(result?.error || !result) throw Object.assign(new Error('Security report data unavailable'),{code:'SECURITY_REPORT_READ_FAILED'});return result}
function rows(result) {const data=checked(result).data;if(!Array.isArray(data)) throw new Error('Invalid security report data');return data}
function exact(result) {const n=checked(result).count;if(!Number.isSafeInteger(n)||n<0) throw new Error('Security report count unavailable');return n}
function pageOf(items,limit,map) {return {items:items.slice(0,limit).map(map),hasMore:items.length>limit}}
// No timers, mutations, auth bypass, or unbounded SELECT. Caller must enforce admin authorization.
export function createSecurityReportQueries(db,{clock=Date.now}={}) {
  if(typeof db?.from!=='function') throw new TypeError('Security report database client required')
  return Object.freeze({
    async list(input={}) {
      const {status,days,page,limit}=parseReportFilters(input)
      if(['queued','running'].includes(status)) return {ok:true,reports:[],hasMore:false} // terminal storage only
      const now=clock();const from=new Date(now-days*86400000).toISOString();const until=new Date(now).toISOString()
      let q=db.from(RUNS_TABLE).select(RUN_COLUMNS).gte('finished_at',from).lte('finished_at',until)
      if(status!=='all') q=q.eq('status',status)
      const offset=(page-1)*limit
      const result=pageOf(rows(await q.order('finished_at',{ascending:false}).order('id',{ascending:false}).range(offset,offset+limit)),limit,mapRun)
      return {ok:true,reports:result.items,hasMore:result.hasMore}
    },
    async details(id,input={}) {
      validateReportId(id);const {page,limit}=parseFindingPage(input)
      const report=checked(await db.from(RUNS_TABLE).select(DETAIL_COLUMNS).eq('id',id).maybeSingle()).data
      if(!report) return null
      const offset=(page-1)*limit
      const result=pageOf(rows(await db.from(FINDINGS_TABLE).select(FINDING_COLUMNS).eq('report_id',id).order('id',{ascending:true}).range(offset,offset+limit)),limit,mapFinding)
      return {ok:true,report:{...mapRun(report),summary:report.summary,expiresAt:report.expires_at,retentionHeld:report.retention_held,findings:result.items},hasMoreFindings:result.hasMore}
    },
    async summary({nextScheduledAt=null}={}) {
      if(nextScheduledAt!==null && (typeof nextScheduledAt!=='string'||!Number.isFinite(Date.parse(nextScheduledAt)))) throw new TypeError('Invalid schedule time')
      const [activity,last,unresolved,critical]=await Promise.all([
        db.from(RUNS_TABLE).select('id,title,source,status,finished_at').order('finished_at',{ascending:false}).order('id',{ascending:false}).limit(5),
        db.from(RUNS_TABLE).select('finished_at').in('type',SCANS).in('status',SCAN_FINISHED).order('finished_at',{ascending:false}).limit(1),
        db.from(FINDINGS_TABLE).select('id',{count:'exact',head:true}).neq('resolution','resolved'),
        db.from(FINDINGS_TABLE).select('id',{count:'exact',head:true}).neq('resolution','resolved').eq('severity','critical'),
      ])
      return {ok:true,summary:{lastCompletedAt:rows(last)[0]?.finished_at??null,nextScheduledAt,unresolvedCount:exact(unresolved),criticalCount:exact(critical),activity:rows(activity).map(r=>({id:r.id,title:r.title,source:r.source,status:r.status,occurredAt:r.finished_at}))}}
    },
  })
}
