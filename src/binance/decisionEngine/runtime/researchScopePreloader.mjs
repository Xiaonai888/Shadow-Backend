import { normalizeResearchAccountId } from './researchAccountSnapshot.mjs';
import { prepareResearchBatch } from './preparedResearchBatch.mjs';

/**
 * A single-use lease around a trusted server reader. No cross-preview cache,
 * no polling, no retries. A stop or clear during the read invalidates it.
 */
export function createResearchScopePreloader({ accountId, readScope, enabled = () => false, clock = Date.now } = {}) {
  const id = normalizeResearchAccountId(accountId);
  if (![readScope, enabled, clock].every(v => typeof v === 'function')) throw Error('INVALID_SCOPE_PROVIDER');
  let current = null, busy = false, epoch = 0;
  const active = () => { try { return enabled() === true; } catch { return false; } };
  function clear() { epoch++; current = null; }
  function isCurrent() {
    try {
      if (current && active() && current.isFresh(clock())) return true;
    } catch { /* fail closed */ }
    clear(); return false;
  }
  return Object.freeze({
    clear, isCurrent,
    async load() {
      if (busy || current) return false;
      if (!active()) return false;
      busy = true;
      const start = clockSafe(), token = ++epoch;
      try {
        if (start === null) return false;
        const source = await readScope(Object.freeze({ accountId: id }));
        const nowMs = clockSafe();
        if (epoch !== token || !active() || nowMs === null || nowMs < start || nowMs - start > 15000)
          return false;
        current = prepareResearchBatch({ expectedAccountId: id, source, nowMs });
        return true;
      } catch { current = null; return false; }
      finally { busy = false; }
    },
    scopeFor() { return isCurrent() ? current.batch : null; },
    decisionScopeFor(request) {
      if (!isCurrent()) return null;
      const now = clockSafe();
      if (now === null || !current?.isFresh(now) || !Number.isSafeInteger(request?.nowMs) ||
          request.nowMs > now || now - request.nowMs > 15000) return null;
      return current.decisionScopeFor(request);
    },
  });
  function clockSafe() {
    try { const value = clock(); return Number.isSafeInteger(value) && value >= 0 ? value : null; }
    catch { return null; }
  }
}
