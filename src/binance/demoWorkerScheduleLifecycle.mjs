import {INTERVAL_MS} from './demoWorkerSchedulePolicy.mjs';

// A single in-process research scheduler. Errors are observable as bounded,
// sanitized diagnostics, not swallowed or forwarded as raw provider messages.
const RESULTS = new Set([
  'COMPLETE', 'NOT_COMPLETED', 'BLOCKED', 'FAILED', 'DISABLED',
  'BUSY', 'ALREADY_ATTEMPTED', 'NOT_CONFIGURED'
]);
const FAILURES = new Set(['NOT_COMPLETED', 'BLOCKED', 'FAILED', 'NOT_CONFIGURED']);

export function createDemoWorkerScheduleLifecycle({
  dispatch, setTimer = setInterval, clearTimer = clearInterval,
  onFailure = () => {}
} = {}) {
  if (typeof dispatch !== 'function' || typeof setTimer !== 'function' ||
      typeof clearTimer !== 'function' || typeof onFailure !== 'function') {
    throw Error('INVALID_DISPATCH');
  }

  let timer = null;
  let pending = null;
  let generation = 0;
  let lastOutcome = 'NOT_RUN';
  let failedTicks = 0;

  function report(code) {
    lastOutcome = code;
    if (failedTicks < Number.MAX_SAFE_INTEGER) failedTicks++;
    try { onFailure(code); } catch { /* monitoring must not break shutdown */ }
  }

  function tick(current) {
    if (current !== generation || pending !== null) return;
    pending = Promise.resolve()
      .then(() => current === generation ? dispatch() : 'STOPPED')
      .then(value => {
        if (current !== generation) return;
        if (!RESULTS.has(value)) report('INVALID_DISPATCH_RESULT');
        else if (FAILURES.has(value)) report(value);
        else lastOutcome = value;
      })
      .catch(() => { if (current === generation) report('DISPATCH_FAILED'); })
      .finally(() => { pending = null; });
  }

  return Object.freeze({
    start() {
      if (timer !== null || pending !== null) return false;
      const current = ++generation;
      try {
        const handle = setTimer(() => tick(current), INTERVAL_MS);
        if (handle == null) { report('TIMER_START_FAILED'); return false; }
        timer = handle;
        timer?.unref?.();
        return true;
      } catch {
        report('TIMER_START_FAILED');
        return false;
      }
    },
    async stop() {
      ++generation;
      if (timer !== null) {
        const handle = timer;
        timer = null;
        try { clearTimer(handle); } catch { report('TIMER_STOP_FAILED'); }
      }
      await pending;
    },
    status() {
      return Object.freeze({
        running: timer !== null,
        inFlight: pending !== null,
        executionAllowed: false
      });
    },
    diagnostics() {
      return Object.freeze({
        lastOutcome, failedTicks,
        running: timer !== null,
        inFlight: pending !== null,
        researchOnly: true,
        executionAllowed: false
      });
    }
  });
}
