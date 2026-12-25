// Diagnostic-only counters. No imports of Supabase, no timers, no I/O.
// The existing 15-minute System Control snapshot carries the window data.
import { randomUUID } from 'node:crypto'

const WINDOW_MS = 15 * 60 * 1000
const MAX_WINDOWS = 192 // 48 hours, fixed memory bound
const MAX_COUNTERS = 384 // per window, across all scopes
const MAX_WORKERS = 8
const PROCESS_ID = randomUUID()
const windows = new Map()
let instanceSequence = 0
const scope = value => value === 'km' || value === 'en' || value === 'all' ? value : 'other'
const windowStart = time => Math.floor(time / WINDOW_MS) * WINDOW_MS
const validMetric = key => typeof key === 'string' && /^[a-z0-9_.-]{1,80}$/.test(key)
const iso = n => new Date(n).toISOString()
const dueTime = value => {
  const t = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(t) ? t : null
}
const allowedStates = new Set(['idle','disabled','sent','edited','queued','retry','failed','error','claim_lost','uncertain','cancelled','skipped','completed','recovered','not_due','claimed','done','busy'])

function prune(start) {
  for (const key of windows.keys()) {
    if (key < start - (MAX_WINDOWS - 1) * WINDOW_MS) windows.delete(key)
  }
  while (windows.size > MAX_WINDOWS) windows.delete(windows.keys().next().value)
}

function copyWindow(row) {
  return {
    schema_version: 1,
    window_start: iso(row.start),
    window_end: iso(row.start + WINDOW_MS),
    process_id: PROCESS_ID,
    first_event_at: iso(row.first),
    last_event_at: iso(row.last),
    scheduler_instances_observed: [...row.workers],
    scheduler_instance_overflow: row.workerOverflow,
    dropped_counter_updates: row.dropped,
    counts: { ...row.counts },
  }
}

export function createPromotionSchedulerDiagnostics({ clock = Date.now } = {}) {
  const workerId = ++instanceSequence
  const lastDue = new Map() // max 2 versions x 4 fixed language scopes
  function count(language, metric, amount = 1) {
    // Instrumentation must never break or delay the business operation.
    try {
      if (!validMetric(metric) || !Number.isSafeInteger(amount) || amount <= 0) return
      const now = clock()
      if (!Number.isFinite(now)) return
      const start = windowStart(now)
      let row = windows.get(start)
      if (!row) {
        row = { start, first: now, last: now, workers: new Set(), workerOverflow: false, dropped: 0, counts: Object.create(null), size: 0 }
        windows.set(start, row)
        prune(start)
      }
      row.first = Math.min(row.first, now)
      row.last = Math.max(row.last, now)
      if (row.workers.size < MAX_WORKERS) row.workers.add(workerId)
      else if (!row.workers.has(workerId)) row.workerOverflow = true
      const key = scope(language) + '.' + metric
      if (!Object.hasOwn(row.counts, key)) {
        if (row.size >= MAX_COUNTERS) { row.dropped++; return }
        row.size++
      }
      row.counts[key] = Math.min(Number.MAX_SAFE_INTEGER, (row.counts[key] || 0) + amount)
    } catch {}
  }
  function due(language, version, value, failed = false) {
    try {
      if (failed) { count(language, version + '.due.error'); return }
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        count(language, version + '.due.invalid'); return
      }
      const event = dueTime(value.event_due_at)
      const queue = dueTime(value.queue_due_at)
      const priority = dueTime(value.priority_until)
      const state = JSON.stringify([event, queue, priority, !!value.update_waiting, !!value.update_ready, !!value.scheduled_ready])
      const key = scope(language) + '.' + version
      if (lastDue.get(key) === state) count(language, version + '.due.same_state')
      else count(language, version + '.due.changed_state')
      lastDue.set(key, state)
      if (event === null && queue === null && priority === null && !value.update_waiting && !value.update_ready && !value.scheduled_ready) count(language, version + '.due.empty_state')
      if (event !== null && event <= clock()) count(language, version + '.due.event_ready')
      if (queue !== null && queue <= clock()) count(language, version + '.due.queue_ready')
      if (value.update_waiting) count(language, version + '.due.update_waiting')
      if (value.scheduled_ready) count(language, version + '.due.scheduled_ready')
    } catch {}
  }
  function edit(language, value, failed = false) {
    try {
      if (failed) count(language, 'edit_due.error')
      else if (value === null) count(language, 'edit_due.empty')
      else if (dueTime(value) === null) count(language, 'edit_due.invalid')
      else count(language, dueTime(value) <= clock() ? 'edit_due.ready' : 'edit_due.future')
    } catch {}
  }
  function outcome(language, stage, value) {
    try {
      if (!value || typeof value !== 'object') { count(language, stage + '.no_result'); return }
      if (value.state !== undefined) count(language, stage + '.state.' + (allowedStates.has(value.state) ? value.state : 'other'))
      if (value.more) count(language, stage + '.more')
      for (const field of ['added','queued','skipped','retry']) {
        if (Number.isSafeInteger(value[field]) && value[field] >= 0) {
          if (value[field] > 0) count(language, stage + '.' + field, value[field])
          else count(language, stage + '.' + field + '_zero')
        }
      }
    } catch {}
  }
  function delay(language, reason, ms, category = 'next') {
    try {
      count(language, category + '.' + reason)
      if (!Number.isFinite(ms)) return
      count(language, (category === 'timer' ? 'timer_delay.' : 'delay.') + (ms <= 1000 ? 'le_1s' : ms <= 5000 ? 'le_5s' : ms <= 15000 ? 'le_15s' : ms <= 60000 ? 'le_60s' : ms <= 300000 ? 'le_5m' : 'gt_5m'))
    } catch {}
  }
  return { count, due, edit, outcome, delay }
}

// Called by the already existing snapshot writer. No destructive draining, so
// a failed save does not destroy retained measurements.
export function getPromotionSchedulerDiagnosticWindow(from, to) {
  if (!Number.isFinite(from) || to !== from + WINDOW_MS || from !== windowStart(from)) return null
  const row = windows.get(from)
  return row ? copyWindow(row) : null
}

// The report already loads these stored rows, so no new database requests.
// Prefer stored completed windows over live copies; never sum them twice.
// Retain at most the latest 48h of the requested range in the diagnostic report.
export function buildPromotionSchedulerDiagnosticHistory(stored, from, to) {
  const lower = Math.max(from, to - MAX_WINDOWS * WINDOW_MS)
  const selected = new Map()
  for (const entry of Array.isArray(stored) ? stored : []) {
    const row = entry?.payload?.telegram_promotion_scheduler
    const start = Date.parse(entry?.window_start || '')
    const end = Date.parse(entry?.window_end || '')
    if (row?.schema_version !== 1 || !Number.isFinite(start) || end !== start + WINDOW_MS ||
        end <= lower || start >= to || row.window_start !== iso(start) || row.window_end !== iso(end)) continue
    selected.set(start, { ...row, source: 'stored' })
  }
  for (const [start, row] of windows) {
    if (start + WINDOW_MS <= lower || start >= to || selected.has(start)) continue
    selected.set(start, { ...copyWindow(row), source: 'live_memory' })
  }
  const result = [...selected.values()].sort((a,b) => Date.parse(a.window_start) - Date.parse(b.window_start))
  const counts = Object.create(null)
  const observedProcesses = new Set()
  let dropped = 0
  for (const row of result) {
    if (typeof row.process_id === 'string') observedProcesses.add(row.process_id)
    dropped += Number(row.dropped_counter_updates) || 0
    for (const [key, value] of Object.entries(row.counts || {})) {
      if (validMetric(key) && Number.isSafeInteger(value) && value >= 0) counts[key] = Math.min(Number.MAX_SAFE_INTEGER, (counts[key] || 0) + value)
    }
  }
  return {
    schema_version: 1,
    status: result.length ? 'observed' : 'no_retained_evidence',
    scope: 'scheduler instrumentation only; not provider billing or additional requests',
    requested_from: iso(from), requested_to: iso(to), diagnostic_from: iso(lower),
    window_minutes: 15,
    window_count: result.length,
    expected_overlapping_windows: Math.ceil((to - windowStart(lower)) / WINDOW_MS),
    stored_windows: result.filter(row => row.source === 'stored').length,
    live_windows: result.filter(row => row.source === 'live_memory').length,
    process_instances_observed: observedProcesses.size,
    dropped_counter_updates: dropped,
    note: 'Counts cover whole overlapping 15-minute buckets, including partial report edges. Missing windows are unmeasured, not zero. Stored windows survive restarts; unsaved memory may be lost. Each stored window reflects the process that wrote it, not a census of all deployed workers. A repeated due state measures unchanged scheduling fields, not proof of a bug. Method invocations are not provider-billed request totals. Next reason is the first winning deadline on ties.',
    counts: { ...counts },
    windows: result,
  }
}
