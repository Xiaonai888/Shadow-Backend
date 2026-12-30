// Adapt the existing recovery-only SELL hook to the STRICT read-only
// diagnostics contract of demoRefreshScheduledRuntime. Never issue an order.
const DENIED = Object.freeze({
  researchOnly: true,
  executionAllowed: false,
  reservationAllowed: false,
  submitAllowed: false,
  releaseAllowed: false,
  retryAllowed: false,
});
const statusOf = value => typeof value === 'string' && /^[A-Z_]{1,48}$/.test(value)
  ? value : 'INVALID_MONITOR_RESULT';

export function createDemoProtectiveSellObservationHook({ hook } = {}) {
  if (!hook || !['observe', 'revoke', 'drain', 'diagnostics'].every(k =>
    typeof hook[k] === 'function')) throw Error('INVALID_SELL_OBSERVATION_HOOK');
  let stopped = false;
  let pending = null;
  const status = value => Object.freeze({ ...DENIED, status: statusOf(value), signal: null });
  return Object.freeze({
    async observe(slot) {
      if (stopped || pending !== null) return status('DISABLED_OR_BUSY');
      // Do not permit a diagnostic response to advertise trading authority,
      // even if a future hook implementation accidentally returns it.
      const operation = Promise.resolve().then(() => hook.observe(slot));
      pending = operation;
      try {
        const result = await operation;
        if (stopped) return status('REVOKED');
        if (result?.executionAllowed !== false) return status('HELD_REVIEW_REQUIRED');
        return status(result.status);
      } catch {
        return status('MONITOR_UNAVAILABLE');
      } finally {
        if (pending === operation) pending = null;
      }
    },
    revoke() {
      stopped = true;
      try { hook.revoke(); } catch { /* still revoked */ }
    },
    async drain() {
      try { await pending; } catch { /* pending observation is non-executable */ }
      try { await hook.drain(); } catch { /* no restart */ }
    },
    diagnostics() {
      let details = null;
      try { details = hook.diagnostics(); } catch { /* preserve isolation */ }
      return Object.freeze({ ...DENIED, stopped,
        inFlight: pending !== null,
        lastStatus: statusOf(details?.lastStatus ?? 'NOT_RUN'),
      });
    },
  });
}
