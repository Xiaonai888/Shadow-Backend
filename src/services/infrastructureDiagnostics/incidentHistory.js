// Each distinct measurement contributes at most once. Unknown observations never resolve incidents.
const DAY = 86400000
const LIMIT = 500
const validId = value => typeof value === 'string' && /^[a-z0-9_]{1,64}$/.test(value)
const safeCode = value => typeof value === 'string' && /^[A-Z0-9_]{1,100}$/.test(value) ? value : 'UNKNOWN'
export function createIncidentHistory({ minimumIntervalMs = 60000, retentionMs = 30 * DAY, maxEvents = LIMIT, checkpoint = null } = {}) {
  const states = new Map(); let events = []; let latestTime = -Infinity
  // A checkpoint is server-owned data. Reject malformed state rather than silently
  // resetting an active incident. No provider payloads or credentials are retained.
  if (checkpoint !== null) {
    if (checkpoint?.version !== 1 || !Array.isArray(checkpoint.states) || checkpoint.states.length > 64 || !Array.isArray(checkpoint.events) || checkpoint.events.length > LIMIT || !(checkpoint.latest_time === null || Number.isFinite(checkpoint.latest_time))) throw new Error('INVALID_INCIDENT_CHECKPOINT')
    latestTime = checkpoint.latest_time ?? -Infinity
    for (const entry of checkpoint.states) {
      const id = entry?.check_id, state = entry?.state
      if (!validId(id) || states.has(id) || !state || typeof state.open !== 'boolean' || !Number.isInteger(state.streak) || state.streak < 0 || state.streak > 2 || ![null,'FAILED','HEALTHY'].includes(state.lastStatus) || !Number.isFinite(state.lastCounted) || state.lastCounted > latestTime || (state.open && (!Number.isFinite(Date.parse(state.openedAt)) || !Number.isFinite(Date.parse(state.firstFailure))))) throw new Error('INVALID_INCIDENT_CHECKPOINT')
      for (const date of [state.firstFailure,state.openedAt]) if (date !== null && !Number.isFinite(Date.parse(date))) throw new Error('INVALID_INCIDENT_CHECKPOINT')
      states.set(id,{open:state.open,streak:state.streak,lastStatus:state.lastStatus,lastCounted:state.lastCounted,firstFailure:state.firstFailure,openedAt:state.openedAt})
    }
    events = checkpoint.events.map(event => {
      if (!validId(event?.check_id) || !Number.isFinite(Date.parse(event.at)) || Date.parse(event.at)>latestTime) throw new Error('INVALID_INCIDENT_CHECKPOINT')
      if (event.type === 'INCIDENT_OPENED' && Number.isFinite(Date.parse(event.first_failure_at))) return {type:event.type,check_id:event.check_id,code:safeCode(event.code),at:event.at,first_failure_at:event.first_failure_at}
      if (event.type === 'INCIDENT_RECOVERED' && Number.isFinite(Date.parse(event.opened_at))) return {type:event.type,check_id:event.check_id,at:event.at,opened_at:event.opened_at}
      throw new Error('INVALID_INCIDENT_CHECKPOINT')
    })
  }
  function trim(time) { events = events.filter(e => Date.parse(e.at) >= time - retentionMs).slice(-maxEvents) }
  function observe(report) {
    const time = Date.parse(report?.measured_at)
    if (!Number.isFinite(time) || time <= latestTime || !Array.isArray(report?.probes)) return []
    latestTime = time
    const added = []; const seen = new Set()
    for (const probe of report.probes) {
      if (!validId(probe?.id) || seen.has(probe.id)) continue
      seen.add(probe.id)
      let state = states.get(probe.id) || { open: false, streak: 0, lastStatus: null, lastCounted: -Infinity, firstFailure: null, openedAt: null }
      if (!['FAILED','HEALTHY'].includes(probe.status)) {
        state = { ...state, streak: 0, lastStatus: null, lastCounted: time, firstFailure: state.open ? state.firstFailure : null }
        states.set(probe.id,state); continue
      }
      if (time - state.lastCounted < minimumIntervalMs) {
        if (state.lastStatus !== probe.status) { state.streak = 0; state.lastStatus = null; state.lastCounted = time }
        states.set(probe.id,state); continue
      }
      state.streak = state.lastStatus === probe.status ? Math.min(2, state.streak + 1) : 1
      state.lastStatus = probe.status; state.lastCounted = time
      if (!state.open && probe.status === 'FAILED' && state.streak === 1) state.firstFailure = new Date(time).toISOString()
      if (!state.open && probe.status === 'FAILED' && state.streak >= 2) {
        state.open = true; state.openedAt = new Date(time).toISOString()
        added.push({ type: 'INCIDENT_OPENED', check_id: probe.id, code: safeCode(probe.code), at: state.openedAt, first_failure_at: state.firstFailure })
      } else if (state.open && probe.status === 'HEALTHY' && state.streak >= 2) {
        added.push({ type: 'INCIDENT_RECOVERED', check_id: probe.id, at: new Date(time).toISOString(), opened_at: state.openedAt })
        state.open = false; state.firstFailure = null; state.openedAt = null
      }
      states.set(probe.id,state)
    }
    // Missing checks break confirmation streaks but never close active incidents.
    for (const [id,state] of states) if (!seen.has(id)) { state.streak = 0; state.lastStatus = null; state.lastCounted = time }
    events.push(...added); trim(time)
    return structuredClone(added)
  }
  function exportCheckpoint(now = Date.now()) {
    trim(now)
    return {version:1,latest_time:Number.isFinite(latestTime)?latestTime:null,states:[...states].sort(([a],[b])=>a.localeCompare(b)).map(([check_id,state])=>({check_id,state:{...state}})),events:structuredClone(events)}
  }
  return { observe, exportCheckpoint, snapshot(now = Date.now()) { trim(now); return { storage: 'process-memory', events: structuredClone(events), active: [...states].filter(([,s]) => s.open).map(([check_id,s]) => ({check_id, opened_at:s.openedAt, first_failure_at:s.firstFailure})) } } }
}
