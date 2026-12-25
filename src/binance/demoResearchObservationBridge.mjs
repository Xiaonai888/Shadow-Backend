import { normalizeResearchAccountId, isResearchObservationFresh } from './decisionEngine/runtime/researchAccountSnapshot.mjs';
import { normalizeResearchPreviewPolicy } from './researchPreviewPolicy.mjs';

const status = value => Object.freeze({ status: value, researchOnly: true, executionAllowed: false });

/**
 * Explicit one-shot bridge from verified DB observation + trusted server
 * policy to the existing policy gate. No interval, retry, route or trading.
 * The injected policyFor must be a SYNCHRONOUS source of independently
 * verified controls and versioned strategy/risk/protection config. Never
 * synthesize `controlsAt`, disabled flags or missing protective prices.
 */
export function createDemoResearchObservationBridge({ accountId, ledgerFor, policyFor,
  publish, revoke, enabled = () => false, clock = Date.now } = {}) {
  const id = normalizeResearchAccountId(accountId);
  if (typeof ledgerFor?.read !== 'function' ||
      [policyFor, publish, revoke, enabled, clock].some(f => typeof f !== 'function'))
    throw Error('INVALID_OBSERVATION_BRIDGE');
  let epoch = 0, busy = false, closed = false;
  const active = () => { try { return enabled() === true; } catch { return false; } };
  function invalidate() {
    epoch++;
    try { revoke(); } catch { /* no authority if publisher fails */ }
  }
  const safeClock = () => {
    try { const n = clock(); return Number.isSafeInteger(n) && n >= 0 ? n : null; }
    catch { return null; }
  };
  return Object.freeze({
    async refresh() {
      if (closed) return status('CLOSED');
      if (busy) return status('BUSY');
      // Never retain a previous policy while an authority refresh is pending.
      invalidate();
      if (!active()) return status('DISABLED');
      busy = true;
      const generation = epoch;
      try {
        const start = safeClock();
        if (start === null) return status('UNAVAILABLE');
        const ledger = await ledgerFor.read();
        const at = safeClock();
        if (generation !== epoch || closed || !active() || at === null ||
            !isResearchObservationFresh(start, at) ||
            normalizeResearchAccountId(ledger?.accountId) !== id ||
            ledger.status !== 'LEDGER_READY' || ledger.databaseEnabled !== true ||
            ledger.pending !== false || ledger.researchOnly !== true ||
            ledger.executionAllowed !== false || !isResearchObservationFresh(ledger.at, at))
          return status('UNAVAILABLE');
        const raw = policyFor(Object.freeze({ accountId: id, ledger, nowMs: at }));
        if (raw && typeof raw.then === 'function') {
          if (raw instanceof Promise) raw.catch(() => {});
          return status('POLICY_UNAVAILABLE');
        }
        const policy = normalizeResearchPreviewPolicy({ expectedAccountId: id, policy: raw, nowMs: at });
        // A server-observed control record must be as recent as the ledger
        // snapshot. A stale policy cannot be re-stamped with current time.
        if (policy.controlsAt < ledger.at || generation !== epoch || !active() || closed)
          return status('POLICY_UNAVAILABLE');
        const end = safeClock();
        if (end === null || !isResearchObservationFresh(at, end) ||
            !isResearchObservationFresh(ledger.at, end) ||
            !isResearchObservationFresh(policy.controlsAt, end) ||
            generation !== epoch || !active() || closed) return status('UNAVAILABLE');
        const observation = Object.freeze({
          selectedAccountId: id, databaseEnabled: true, pending: false,
          observedAt: policy.controlsAt, policy
        });
        if (publish(observation) !== true) return status('PUBLISH_DENIED');
        return status('READY');
      } catch { return status('UNAVAILABLE'); }
      finally {
        // A denied, revoked or failed refresh must never leave authority.
        // Successful publication is retained only while enabled and current.
        busy = false;
      }
    },
    revoke: invalidate,
    close() { closed = true; invalidate(); },
    status() { return Object.freeze({ busy, closed, researchOnly: true, executionAllowed: false }); }
  });
}
