// Invoked only by the existing scheduler; never creates a timer.
export function createProtectionHistoryTick(runtime, log = console.error) {
  let running = false
  return async function tick(now = Date.now()) {
    if (running) return {status:'busy'}
    running = true
    try {
      const capture = await runtime.flushCompleted(now)
      if (['write_failed','capture_failed','partial'].includes(capture.status)) log('PROTECTION_HISTORY_CAPTURE_ERROR', capture.last_error_code || capture.last_capture_error_code || 'UNKNOWN')
      const cleanup = await runtime.cleanupIfDue(now)
      if (cleanup.status === 'prune_failed') log('PROTECTION_HISTORY_PRUNE_ERROR', cleanup.code)
      return {capture,cleanup}
    } catch {
      log('PROTECTION_HISTORY_TICK_ERROR')
      return {status:'failed'}
    } finally { running = false }
  }
}
