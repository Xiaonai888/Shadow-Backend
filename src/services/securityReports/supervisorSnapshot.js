import { GUARD_NAMES, MAX_SNAPSHOT_AGE_MS, stableGuard, guardLabel } from './reportPolicy.js'

// Shape verified against getSecuritySupervisorSnapshot() in the existing service.
// Never import/start that service here: the caller supplies its existing snapshot.
export function inspectSupervisorSnapshot(snapshot, now) {
  const unknown = (reason) => ({status:'partial',summary:reason,issues:[]})
  const check=snapshot?.last_check
  if (snapshot?.started !== true || !check) return unknown('Supervisor snapshot unavailable.')
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(check.checked_at) || check.checked_at <= 0 || check.checked_at > now || now-check.checked_at > MAX_SNAPSHOT_AGE_MS) return unknown('Supervisor snapshot is stale or invalid.')
  if (check.startup_grace !== false) return unknown('Supervisor startup verification is incomplete.')
  if (typeof check.anomaly !== 'boolean' || !Number.isSafeInteger(check.expected_total) || !Number.isSafeInteger(check.detected_total) || check.expected_total !== GUARD_NAMES.length || check.detected_total < 0 || check.detected_total > check.expected_total || !['missing','unhealthy','unexpected','rejected_guard_reports'].every(k=>Array.isArray(check[k]) && check[k].length<=100)) return unknown('Supervisor snapshot is incomplete.')
  const issues=new Map()
  function add(code,guard) {
    const name=stableGuard(guard), key=`${code}:${name}`
    if (issues.has(key)) return
    const label=guardLabel(name)
    const title=({missing:`${label} missing`,unhealthy:`${label} unhealthy`,unexpected:'Unexpected guard registration',rejected:'Rejected guard report',mismatch:'Guard count mismatch',anomaly:'Supervisor integrity anomaly'})[code]
    issues.set(key,{code,key,source:name,severity:'critical',title,description:'Existing Supervisor reported a guard integrity concern.',recommendedAction:'Review Security Center and the existing Supervisor before changing any protection.'})
  }
  for(const guard of check.missing) add('missing',guard)
  for(const item of check.unhealthy) add('unhealthy',item?.guard)
  for(const item of check.unexpected) add('unexpected',item?.guard)
  for(const item of check.rejected_guard_reports) add('rejected',item?.guard)
  if(check.detected_total!==check.expected_total) add('mismatch','security_supervisor')
  if(check.anomaly && !issues.size) add('anomaly','security_supervisor')
  if(issues.size) return {status:'critical',summary:'Supervisor reported a guard integrity anomaly.',issues:[...issues.values()]}
  return {status:'healthy',summary:'Existing Supervisor verified its expected guards. This is not a vulnerability scan.',issues:[]}
}
