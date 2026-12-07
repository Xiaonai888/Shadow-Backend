import {createHash} from 'node:crypto'
import {stableGuard, timestamp} from './reportPolicy.js'
const LABELS=Object.freeze({security_supervisor_anomaly:'Supervisor integrity anomaly',unregistered_guard_report:'Unregistered guard report',safe_mode_entered:'Security safe mode entered',route_incident_active:'Route security incident',route_incident_reopened:'Route security incident reopened',tamper_attempt_detected:'Tamper attempt detected',ips_defense_escalated:'IPS defense escalated',spam_guard_blocked:'Spam guard blocked activity',spam_guard_degraded:'Spam guard degraded',kill_switch_expiry_failed:'Containment expiry failed',security_response_action_failed:'Security response action failed'})
// Deliberately ignore raw payload, reason, paths, IPs, tokens and identity fields.
export function classifySecurityEvent(event) {
  if (!event || typeof event.event_id !== 'string' || !event.event_id.length || event.event_id.length>100 || !['medium','high','critical'].includes(event.severity)) return null
  let occurredAt
  try { occurredAt=timestamp(event.created_at) } catch { return null }
  const source=stableGuard(event.source)
  const code=Object.hasOwn(LABELS,event.type)?event.type:'other_security_signal'
  const severity=event.severity==='critical'?'critical':'warning'
  const title=LABELS[code] ?? 'Security signal requires review'
  const eventKey=createHash('sha256').update(event.event_id).digest('hex')
  return {eventKey,code,source,severity,title,occurredAt,occurredAtMs:event.created_at,description:'The existing security control plane published a security signal.',recommendedAction:'Review the existing guard and its incident history before deciding on remediation.'}
}
