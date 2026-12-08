import { RUNS_TABLE,FINDINGS_TABLE,REPORT_TYPES,TERMINAL_STATUSES,validateReportId } from './reportStorageContract.js'
import { GUARD_NAMES } from './reportPolicy.js'
import { EXPORT_POLICY as P,parseExportScope,exportError,exportCheckpoint } from './securityReportExportPolicy.js'
// Export only structured metadata. Do not select free-text, raw logs, IP, actor IDs,
// tokens, paths, arbitrary payloads, or configuration values from the database.
const RUN='id,type,source,status,started_at,finished_at,findings_count,expires_at,retention_held'
const FINDING='id,report_id,severity,source,resolution,first_seen_at,last_seen_at,occurrences'
const SOURCES=new Set([...GUARD_NAMES,'unknown','database_security','github','github_actions','external_scanner','security_reports','cloudflare','dependency_scanner','source_code'])
function source(v){return SOURCES.has(v)?v:'unknown'}
function enumValue(v,values){if(!values.includes(v))throw exportError('SECURITY_EXPORT_DATA_INVALID','Invalid stored security report');return v}
function date(v){if(typeof v!=='string'||!Number.isFinite(Date.parse(v)))throw exportError('SECURITY_EXPORT_DATA_INVALID','Invalid stored timestamp');return new Date(v).toISOString()}
function count(v,min,max){if(!Number.isSafeInteger(v)||v<min||v>max)throw exportError('SECURITY_EXPORT_DATA_INVALID','Invalid stored count');return v}
function run(r){if(typeof r.retention_held!=='boolean')throw exportError('SECURITY_EXPORT_DATA_INVALID','Invalid retention state');return {id:validateReportId(r.id),type:enumValue(r.type,REPORT_TYPES),source:source(r.source),status:enumValue(r.status,TERMINAL_STATUSES),started_at:date(r.started_at),finished_at:date(r.finished_at),findings_count:count(r.findings_count,0,100),expires_at:date(r.expires_at),retention_held:r.retention_held}}
function finding(r){return {id:validateReportId(r.id),report_id:validateReportId(r.report_id),severity:enumValue(r.severity,['warning','critical']),source:source(r.source),resolution:enumValue(r.resolution,['pending','investigating','resolved']),first_seen_at:date(r.first_seen_at),last_seen_at:date(r.last_seen_at),occurrences:count(r.occurrences,1,2147483647)}}
async function read(q,signal){exportCheckpoint(signal);if(typeof q?.abortSignal!=='function')throw exportError('SECURITY_EXPORT_READ_FAILED','Cancellation unavailable');const result=await q.abortSignal(signal);exportCheckpoint(signal);if(result?.error||!Array.isArray(result?.data))throw exportError('SECURITY_EXPORT_READ_FAILED','Security export data unavailable');return result.data}
function tooLarge(){return exportError('SECURITY_EXPORT_SCOPE_TOO_LARGE','Too many reports or findings. Choose a shorter period, a status, or a single report.')}
export function createSecurityReportExportData({db,clock=Date.now}={}) {
  if(typeof db?.from!=='function')throw new TypeError('Database required')
  return async function collect(input,{signal:parent,checkpoint=()=>{}}={}){
    const scope=parseExportScope(input), deadline=AbortSignal.timeout(P.timeoutMs),signal=parent?AbortSignal.any([parent,deadline]):deadline
    const now=clock(), until=new Date(now).toISOString(), from=scope.reportId?null:new Date(now-scope.days*86400000).toISOString()
    const reports=[],findings=[],ids=new Set(),findingIds=new Set()
    const check=async()=>{exportCheckpoint(signal);await checkpoint();exportCheckpoint(signal)}
    if(!['queued','running'].includes(scope.status)){
      for(let offset=0;offset<=P.maxReports;offset+=P.pageSize){
        await check();let q=db.from(RUNS_TABLE).select(RUN)
        if(scope.reportId)q=q.eq('id',scope.reportId);else{q=q.gte('finished_at',from).lte('finished_at',until);if(scope.status!=='all')q=q.eq('status',scope.status)}
        const rows=await read(q.order('finished_at',{ascending:false}).order('id',{ascending:false}).range(offset,offset+P.pageSize-1),signal)
        if(rows.length>P.pageSize||reports.length+rows.length>P.maxReports)throw tooLarge()
        for(const row of rows){const r=run(row);if(ids.has(r.id))throw exportError('SECURITY_EXPORT_DATA_CHANGED','Report data changed during export');ids.add(r.id);reports.push(r)}
        if(rows.length<P.pageSize)break
      }
    }
    if(scope.reportId&&!reports.length)throw exportError('SECURITY_EXPORT_REPORT_NOT_FOUND','Report not found')
    if(reports.reduce((n,r)=>n+r.findings_count,0)>P.maxFindings)throw tooLarge()
    // Chunk the IN filter and paginate. Read at most maxFindings + one page.
    const reportIds=reports.filter(r=>r.findings_count>0).map(r=>r.id)
    for(let i=0;i<reportIds.length;i+=50){const group=reportIds.slice(i,i+50),allowed=new Set(group)
      for(let offset=0;offset<=P.maxFindings;offset+=P.pageSize){await check();const rows=await read(db.from(FINDINGS_TABLE).select(FINDING).in('report_id',group).order('id',{ascending:true}).range(offset,offset+P.pageSize-1),signal)
        if(rows.length>P.pageSize||findings.length+rows.length>P.maxFindings)throw tooLarge()
        for(const row of rows){const f=finding(row);if(!allowed.has(f.report_id)||findingIds.has(f.id))throw exportError('SECURITY_EXPORT_DATA_CHANGED','Finding data changed during export');findingIds.add(f.id);findings.push(f)}
        if(rows.length<P.pageSize)break
      }
    }
    const counts=new Map();for(const f of findings)counts.set(f.report_id,(counts.get(f.report_id)||0)+1)
    if(reports.some(r=>(counts.get(r.id)||0)!==r.findings_count))throw exportError('SECURITY_EXPORT_DATA_CHANGED','Report data changed during export')
    return {generated_at:until,from,until,scope,reports,findings,coverage:'Structured stored report metadata only; not a full security audit or raw incident log.'}
  }
}
