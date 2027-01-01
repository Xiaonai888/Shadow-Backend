// Observe existing shared-promotion operations only. Never skip, retry or create work.
// No IDs, tokens, jobs, paths, network calls, timers or persistence.
import { observeWorkerRuntime } from './workerRuntimeObservations.service.js'

const mark = (signal, observe) => {
  try { observe('shared_promotion', signal) } catch { /* diagnostics are never critical */ }
}
const nonnegative = value => Number.isSafeInteger(value) && value >= 0 ? value : null

export function observeSharedPromotionStart(observe = observeWorkerRuntime) {
  mark('shared_cycle', observe)
}

export function observeSharedPromotionFailure(observe = observeWorkerRuntime) {
  mark('shared_failure', observe)
}

export function observeSharedPromotionOutcome({ dispatch, publish } = {}, observe = observeWorkerRuntime) {
  // The dispatcher and publisher swallow some failures and continue recovery.
  // Treat an apparently empty cycle as a *candidate*, never a confirmed idle RPC.
  try {
    if (dispatch?.state === 'failed' || publish?.state === 'failed' || publish?.link_error === true) {
      mark('shared_failure', observe)
      return
    }
    if (dispatch?.state !== 'ok' || publish?.state !== 'ok') {
      mark('shared_unknown', observe)
      return
    }
    const batches = nonnegative(dispatch.batches)
    const added = nonnegative(dispatch.added)
    const linked = nonnegative(publish.linked)
    const skipped = nonnegative(publish.skipped)
    if (batches === null || added === null || linked === null || skipped === null) {
      mark('shared_unknown', observe)
      return
    }
    const state = publish.worker?.state
    if (batches === 0 && added === 0 && dispatch.more === false &&
        linked === 0 && skipped === 0 && state === 'idle') {
      mark('shared_no_work_candidate', observe)
    } else if (added > 0 || linked > 0 || skipped > 0 ||
        (typeof state === 'string' && state !== 'idle' && state !== 'busy')) {
      mark('shared_productive', observe)
    } else {
      mark('shared_unknown', observe)
    }
  } catch { mark('shared_unknown', observe) }
}
