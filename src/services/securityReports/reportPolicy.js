// Pure policy; no timers, network, database, or security-control mutations.
export const GUARD_NAMES = Object.freeze(['worker','ips','spam_guard','kill_switch','security_gate','tamper_guard','security_response_assistant','control_plane','security_supervisor'])
export const MAX_SNAPSHOT_AGE_MS = 120_000
const DAY = 86_400_000
const RETENTION = Object.freeze({healthy:7, passed:90, completed:90, warning:180, critical:365, failed:90, partial:90, skipped:90, deferred:90, unknown:90})
export function timestamp(value) {
  if (!Number.isSafeInteger(value) || value <= 0 || value > 8.64e15) throw new TypeError('Invalid timestamp')
  return new Date(value).toISOString()
}
export function retentionFor({status, type, finishedAtMs, hasUnresolved = false}) {
  if (!Object.hasOwn(RETENTION,status)) throw new TypeError('Invalid terminal status')
  timestamp(finishedAtMs)
  const days = type === 'monthly_summary' ? Math.max(365,RETENTION[status]) : type === 'security_event' ? (status === 'completed' ? 30 : RETENTION[status]) : status === 'healthy' && type !== 'guard_health' ? 90 : RETENTION[status]
  return {expiresAt:timestamp(finishedAtMs + days*DAY),retentionHeld:hasUnresolved === true}
}
export function stableGuard(value) { return GUARD_NAMES.includes(value) ? value : 'unknown' }
export function guardLabel(value) {
  return ({worker:'Worker',ips:'IPS',spam_guard:'Spam Guard',kill_switch:'Kill Switch',security_gate:'Security Gate',tamper_guard:'Tamper Guard',security_response_assistant:'Response Assistant',control_plane:'Control Plane',security_supervisor:'Security Supervisor'})[stableGuard(value)] ?? 'Unknown guard'
}
