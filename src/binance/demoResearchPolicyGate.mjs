import {
  normalizeResearchAccountId, isResearchObservationFresh
} from './decisionEngine/runtime/researchAccountSnapshot.mjs';
import { normalizeResearchPreviewPolicy } from './researchPreviewPolicy.mjs';

// Server-owned, one-account, in-memory gate. Only a trusted authority may
// publish observations. Never publish HTTP/client input or fabricate controlsAt.
export function createDemoResearchPolicyGate({ accountId, clock = Date.now } = {}) {
  const id = normalizeResearchAccountId(accountId);
  if (typeof clock !== 'function') throw Error('INVALID_POLICY_CLOCK');
  let latest = null, lease = null, watermark = -1, previousClock = -1, closed = false;

  function observedNow() {
    let value;
    try { value = clock(); } catch { latest = null; return null; }
    if (!Number.isSafeInteger(value) || value < 0 || value < previousClock) {
      latest = null;
      return null;
    }
    previousClock = value;
    return value;
  }
  function invalidate(now) {
    latest = null;
    if (now !== null) watermark = Math.max(watermark, now);
  }
  function fresh() {
    const now = observedNow();
    if (closed || !latest || now === null ||
        !isResearchObservationFresh(latest.controlsAt, now)) {
      latest = null;
      return false;
    }
    return true;
  }
  function matches(scope) {
    try { return normalizeResearchAccountId(scope?.accountId) === id; }
    catch { return false; }
  }
  function isCurrent(token) {
    return fresh() && lease !== null && lease.token === token && lease.policy === latest;
  }
  return Object.freeze({
    publish(observation) {
      if (closed) return false;
      const now = observedNow();
      try {
        if (now === null || observation?.databaseEnabled !== true ||
            observation?.pending !== false ||
            normalizeResearchAccountId(observation.selectedAccountId) !== id ||
            observation.observedAt !== observation.policy?.controlsAt ||
            observation.observedAt <= watermark) throw Error('UNVERIFIED_OBSERVATION');
        const normalized = normalizeResearchPreviewPolicy({
          expectedAccountId: id, policy: observation.policy, nowMs: now
        });
        watermark = normalized.controlsAt;
        latest = normalized;
        return true;
      } catch {
        // A malformed, stopped or replayed observation revokes the old grant.
        invalidate(now);
        return false;
      }
    },
    revoke() { invalidate(observedNow()); },
    close() { closed = true; invalidate(observedNow()); },
    begin() {
      if (lease !== null) return Object.freeze({ status: 'BUSY' });
      if (!fresh()) return Object.freeze({ status: 'DISABLED' });
      const token = Object.freeze({});
      lease = { token, policy: latest };
      return Object.freeze({ status: 'READY', token });
    },
    end(token) { if (lease?.token === token) lease = null; },
    isCurrent,
    accountEnabled(scope) {
      return matches(scope) && lease !== null && isCurrent(lease.token);
    },
    policyFor(scope) {
      if (!matches(scope) || lease === null || !isCurrent(lease.token) ||
          !isResearchObservationFresh(lease.policy.controlsAt, scope.nowMs))
        throw Error('RESEARCH_POLICY_UNAVAILABLE');
      return lease.policy;
    },
    status() {
      return Object.freeze({ ready: fresh(), inFlight: lease !== null, closed,
        researchOnly: true, executionAllowed: false });
    }
  });
}
