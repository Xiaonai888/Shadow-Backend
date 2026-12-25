import { createResearchScopePreloader } from './researchScopePreloader.mjs';
import { createQuoteBoundBatchRuntime } from './quoteBoundBatchRuntime.mjs';

const COOLDOWN_MS = 300000;
const deny = status => Object.freeze({ status, researchOnly: true, executionAllowed: false });

/**
 * Explicit, backend-only preview for ONE selected account.
 * readScope must be a trusted aggregate reader; enabled must reflect the
 * current authoritative account/stop state synchronously. Default OFF.
 * Uses the existing batch runtime, not a second market scanner or worker.
 * No route registration, order submission, database writes or durable claim.
 */
export function createPreparedQuoteBoundRuntime({ accountId, readScope, dataFor, marketFor,
  enabled = () => false, clock = Date.now } = {}) {
  const active = () => { try { return enabled() === true; } catch { return false; } };
  const preload = createResearchScopePreloader({ accountId, readScope, enabled: active, clock });
  const runtime = createQuoteBoundBatchRuntime({ dataFor, marketFor, clock,
    enabled: () => active() && preload.isCurrent(),
    scopeFor: preload.scopeFor, decisionScopeFor: preload.decisionScopeFor });
  let busy = false, lastStart = null;
  return Object.freeze({
    async preview() {
      if (!active()) return deny('DISABLED');
      if (busy) return deny('BUSY');
      let now;
      try { now = clock(); } catch { return deny('CLOCK_INVALID'); }
      if (!Number.isSafeInteger(now) || now < 0) return deny('CLOCK_INVALID');
      if (lastStart !== null && now < lastStart) return deny('CLOCK_REGRESSED');
      // Gate before loading account data; repeated or failed previews cannot
      // bypass the scanner cooldown and spend additional provider requests.
      if (lastStart !== null && now - lastStart < COOLDOWN_MS) return deny('THROTTLED');
      busy = true; lastStart = now;
      try {
        if (!await preload.load()) return deny(active() ? 'ACCOUNT_SCOPE_UNAVAILABLE' : 'DISABLED');
        if (!preload.isCurrent()) return deny('ACCOUNT_SCOPE_UNAVAILABLE');
        const report = await runtime.preview();
        if (!active()) return deny('DISABLED');
        if (!preload.isCurrent()) return deny('ACCOUNT_SCOPE_UNAVAILABLE');
        return report;
      } catch { return deny('PREVIEW_UNAVAILABLE'); }
      finally { preload.clear(); busy = false; }
    },
  });
}
