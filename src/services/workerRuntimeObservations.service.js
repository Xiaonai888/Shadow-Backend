// Bounded, process-local worker observations. Never polls, persists or contacts a provider.
// Signals are deliberately allowlisted: no job IDs, users, tokens or arbitrary strings.
const WINDOW_MS = 15 * 60_000
const MAX_WINDOWS = 4
const WORKERS = new Set(['social_promotion', 'admin_media_jobs', 'shared_promotion'])
const SIGNALS = new Set([
  'tick', 'disabled', 'busy', 'poll', 'poll_empty', 'poll_has_work', 'poll_error',
  'plan_attempt', 'plan_queued', 'plan_error', 'worker_run', 'worker_error',
  'shared_run', 'shared_error', 'start', 'wake', 'stop',
  'claim_attempt', 'claim_empty', 'claim_job', 'claim_error',
  'settled', 'job_error', 'cleanup_error',
  // Aggregate shared stage outcomes; not confirmations that individual RPCs are wasteful.
  'shared_cycle', 'shared_no_work_candidate', 'shared_productive', 'shared_failure', 'shared_unknown',
])
const count = v => Number.isSafeInteger(v) && v > 0 ? v : 0

export function createWorkerRuntimeObservations({ clock = Date.now } = {}) {
  const windows = new Map()
  function prune(now) {
    const start = Math.floor(now / WINDOW_MS) * WINDOW_MS
    for (const key of windows.keys()) if (key < start - (MAX_WINDOWS - 1) * WINDOW_MS) windows.delete(key)
    while (windows.size > MAX_WINDOWS) windows.delete(windows.keys().next().value)
  }
  function observe(worker, signal, amount = 1) {
    // Instrumentation must not impact a payment or publishing workflow.
    try {
      if (!WORKERS.has(worker) || !SIGNALS.has(signal) || !count(amount)) return false
      const now = clock()
      if (!Number.isFinite(now) || now < 0) return false
      const start = Math.floor(now / WINDOW_MS) * WINDOW_MS
      prune(now)
      let window = windows.get(start)
      if (!window) { window = new Map(); windows.set(start, window) }
      let signals = window.get(worker)
      if (!signals) { signals = Object.create(null); window.set(worker, signals) }
      signals[signal] = Math.min(Number.MAX_SAFE_INTEGER, (signals[signal] || 0) + amount)
      return true
    } catch { return false }
  }
  function snapshot({ now = clock() } = {}) {
    const time = Number.isFinite(now) && now >= 0 ? now : clock()
    prune(time)
    const start = Math.floor(time / WINDOW_MS) * WINDOW_MS - (MAX_WINDOWS - 1) * WINDOW_MS
    const totals = new Map()
    const covered = new Map()
    let observedWindows = 0
    for (const [stamp, window] of windows) {
      if (stamp < start || stamp > time) continue
      observedWindows++
      for (const [name, signals] of window) {
        let target = totals.get(name)
        if (!target) { target = Object.create(null); totals.set(name, target) }
        covered.set(name, (covered.get(name) || 0) + 1)
        for (const [signal, value] of Object.entries(signals)) {
          target[signal] = Math.min(Number.MAX_SAFE_INTEGER, (target[signal] || 0) + value)
        }
      }
    }
    const workers = [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([worker, signals]) => ({
      worker, counts: { ...signals },
      // Number of buckets with observations for this worker (not continuous uptime).
      worker_observed_windows: covered.get(worker) || 0,
      confirmed_empty_operations: worker === 'admin_media_jobs' ? signals.claim_empty || 0 : worker === 'social_promotion' ? signals.poll_empty || 0 : null,
      // Shared outcomes can mask internal errors and contain multiple RPCs.
      potential_no_work_cycles: worker === 'shared_promotion' ? signals.shared_no_work_candidate || 0 : null,
      empty_operations_are_waste: false,
    }))
    return {
      version: 1,
      status: observedWindows ? 'partial_process_observation' : 'unavailable',
      mode: 'read_only_process_memory',
      from: new Date(start).toISOString(),
      to: new Date(time).toISOString(),
      window_ms: WINDOW_MS,
      observed_windows: observedWindows,
      workers,
      coverage: { process_local: true, max_windows: MAX_WINDOWS, allowlisted_workers: WORKERS.size,
        missing_worker_is_unknown: true, restarted_process_history_unavailable: true,
        worker_observed_windows_are_not_continuous_uptime: true },
      limitations: 'Shared no-work cycles are candidates, not confirmed empty RPCs. Empty claims/polls are observed outcomes, not proof of waste. Counts are process-local, not provider-billed requests. No cross-instance aggregation or retained history.',
      new_db_requests: 0,
      new_timers: 0,
    }
  }
  return Object.freeze({ observe, snapshot })
}

const current = createWorkerRuntimeObservations()
export const observeWorkerRuntime = current.observe
export const getWorkerRuntimeObservationsSnapshot = current.snapshot
