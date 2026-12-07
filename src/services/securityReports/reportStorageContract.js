import { retentionFor } from './reportPolicy.js'
export const RUNS_TABLE = 'shadow_security_report_runs'
export const FINDINGS_TABLE = 'shadow_security_report_findings'
export const STORE_RPC = 'shadow_store_security_report_v1'
export const REPORT_TYPES = Object.freeze(['guard_health','security_event','daily_scan','weekly_scan','targeted_scan','change_scan','monthly_summary'])
export const TERMINAL_STATUSES = Object.freeze(['healthy','passed','completed','warning','critical','failed','partial','skipped','deferred','unknown'])
export const FILTER_STATUSES = Object.freeze(['all',...TERMINAL_STATUSES,'running','queued'])
export const RUN_COLUMNS = 'id,title,type,source,status,started_at,finished_at,findings_count'
export const DETAIL_COLUMNS = RUN_COLUMNS+',summary,expires_at,retention_held'
export const FINDING_COLUMNS = 'id,title,severity,source,resolution,first_seen_at,last_seen_at,occurrences,description,recommended_action'
const requireValue = (ok) => {if (!ok) throw new TypeError('Invalid security report data')}
export function validateReportId(id) {requireValue(typeof id==='string' && /^[a-f0-9]{64}$/.test(id));return id}
function str(value,max,min=1) {requireValue(typeof value==='string' && value.length>=min && value.length<=max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value));return value}
function source(value,max) {str(value,max);requireValue(/^[a-z][a-z0-9_]*$/.test(value));return value}
function iso(value) {requireValue(typeof value==='string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString()===value);return value}
function count(value,min,max) {requireValue(Number.isSafeInteger(value)&&value>=min&&value<=max);return value}
// Only accepts trusted internal report-builder output, never request bodies or arbitrary event payloads.
// Copy explicit fields; no spread of raw payloads. Retention is recomputed, not caller-controlled.
export function encodeStoredReport(report) {
  requireValue(report && REPORT_TYPES.includes(report.type) && TERMINAL_STATUSES.includes(report.status))
  requireValue(Array.isArray(report.findings) && report.findings.length<=100 && report.findingsCount===report.findings.length)
  const id=validateReportId(report.id), startedAt=iso(report.startedAt), finishedAt=iso(report.finishedAt)
  requireValue(Date.parse(startedAt)<=Date.parse(finishedAt))
  const seen=new Set()
  const findings=report.findings.map(f=>{
    const key=validateReportId(f.id);requireValue(!seen.has(key));seen.add(key)
    requireValue(['warning','critical'].includes(f.severity) && f.resolution==='pending')
    const first=iso(f.firstSeenAt),last=iso(f.lastSeenAt);requireValue(Date.parse(first)<=Date.parse(last))
    return {id:key,title:str(f.title,160),severity:f.severity,source:source(f.source,100),first_seen_at:first,last_seen_at:last,occurrences:count(f.occurrences,1,2147483647),description:str(f.description,1000,0),recommended_action:str(f.recommendedAction,1000,0)}
  })
  requireValue(!findings.length || ['warning','critical','partial','failed'].includes(report.status))
  requireValue(!findings.some(f=>f.severity==='critical') || ['critical','partial','failed'].includes(report.status))
  const retention=retentionFor({status:report.status,type:report.type,finishedAtMs:Date.parse(finishedAt),hasUnresolved:findings.length>0 || report.retentionHeld===true})
  return {p_report:{id,title:str(report.title,120),type:report.type,source:source(report.source,80),status:report.status,started_at:startedAt,finished_at:finishedAt,findings_count:findings.length,summary:str(report.summary,1000,0),expires_at:retention.expiresAt,retention_held:retention.retentionHeld},p_findings:findings}
}
export function parseReportFilters({status='all',days=30,page=1,limit=20}={}) {
  const integer=(value)=>typeof value==='string' && /^\d{1,4}$/.test(value)?Number(value):value
  days=integer(days);page=integer(page);limit=integer(limit)
  requireValue(FILTER_STATUSES.includes(status)&&[7,30,90,180,365].includes(days)&&Number.isSafeInteger(page)&&page>=1&&page<=1000&&limit===20)
  return {status,days,page,limit}
}
export function parseFindingPage({page=1,limit=20}={}) {return parseReportFilters({page,limit})}
export function mapRun(r) {return {id:r.id,title:r.title,type:r.type,source:r.source,status:r.status,startedAt:r.started_at,finishedAt:r.finished_at,findingsCount:r.findings_count}}
export function mapFinding(f) {return {id:f.id,title:f.title,severity:f.severity,source:f.source,resolution:f.resolution,firstSeenAt:f.first_seen_at,lastSeenAt:f.last_seen_at,occurrences:f.occurrences,description:f.description,recommendedAction:f.recommended_action}}
