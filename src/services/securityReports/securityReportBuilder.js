import {createHash} from 'node:crypto'
import {inspectSupervisorSnapshot} from './supervisorSnapshot.js'
import {classifySecurityEvent} from './securityEventClassifier.js'
import {retentionFor,timestamp} from './reportPolicy.js'
const hash = (value) => createHash('sha256').update(value).digest('hex')
function finding(reportId, issue, at) {
  return {id:hash(`${reportId}:${issue.key ?? issue.code}`),title:issue.title,severity:issue.severity,source:issue.source,resolution:'pending',firstSeenAt:at,lastSeenAt:at,occurrences:1,description:issue.description,recommendedAction:issue.recommendedAction}
}
function build({id,title,type,source,status,summary,atMs,issues}) {
  const at=timestamp(atMs)
  const findings=issues.map(i=>finding(id,i,at))
  return {id,title,type,source,status,startedAt:at,finishedAt:at,findingsCount:findings.length,summary,...retentionFor({status,type,finishedAtMs:atMs,hasUnresolved:findings.length>0}),findings}
}
// slot is assigned by the future persistent scheduler; same slot => same ID.
export function buildGuardHealthReport({snapshot,slot,now=Date.now()}={}) {
  if(typeof slot!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/.test(slot)||!Number.isFinite(Date.parse(slot))||new Date(slot).toISOString().slice(0,16)+'Z'!==slot||Date.parse(slot)>now) throw new TypeError('Invalid report slot')
  timestamp(now)
  const state=inspectSupervisorSnapshot(snapshot,now)
  return build({id:hash(`guard-health:${slot}`),title:'Guard Health Check',type:'guard_health',source:'security_supervisor',status:state.status,summary:state.summary,atMs:now,issues:state.issues})
}
export function buildSecurityEventReport(event) {
  const item=classifySecurityEvent(event)
  if(!item) return null
  return build({id:hash(`security-event:${item.eventKey}`),title:item.title,type:'security_event',source:item.source,status:item.severity,summary:item.description,atMs:item.occurredAtMs,issues:[item]})
}
