// Each distinct measurement contributes at most once. Unknown observations never resolve incidents.
const DAY = 86400000
const LIMIT = 500
const validId = value => typeof value === 'string' && /^[a-z0-9_]{1,64}$/.test(value)
const safeCode = value => typeof value === 'string' && /^[A-Z0-9_]{1,100}$/.test(value) ? value : 'UNKNOWN'
export function createIncidentHistory({ minimumIntervalMs = 60000, retentionMs = 30 * DAY, maxEvents = LIMIT } = {}) {
  const states = new Map(); let events = []; let latestTime = -Infinity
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
      state.streak = state.lastStatus === probe.status ? state.streak + 1 : 1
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
  return { observe, snapshot(now = Date.now()) { trim(now); return { storage: 'process-memory', events: structuredClone(events), active: [...states].filter(([,s]) => s.open).map(([check_id,s]) => ({check_id, opened_at:s.openedAt, first_failure_at:s.firstFailure})) } } }
}
