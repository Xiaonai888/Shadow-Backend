import {evaluateDemoProtection} from './demoProtectionTrigger.mjs';
// Store must provide durable, atomic compare-and-set and unique exit reservation.
// This coordinator never submits trades; a verified execution adapter is needed later.
export function createDemoProtectionCoordinator({store, quoteFor, enabled = () => false, now = () => Date.now()}) {
  if (!store || typeof store.getArmed !== 'function' || typeof store.compareAndSet !== 'function' || typeof store.reserveExitOnce !== 'function' || typeof quoteFor !== 'function') throw new Error('INVALID_PROTECTION_DEPENDENCIES');
  return Object.freeze({
    async inspect(positionId) {
      if (enabled() !== true) return {status:'DISABLED',executionAllowed:false};
      const policy = await store.getArmed(positionId);
      if (!policy) return {status:'NOT_ARMED',executionAllowed:false};
      const quote = await quoteFor(policy.symbol);
      const decision = evaluateDemoProtection(policy, quote, {now:now()});
      if (decision.status === 'BLOCKED') return {...decision,executionAllowed:false};
      if (decision.status === 'WATCHING') {
        if (decision.peakPrice !== policy.peakPrice) {
          const updated = await store.compareAndSet(positionId, policy.revision, {peakPrice:decision.peakPrice, revision:policy.revision + 1});
          if (!updated) return {status:'RETRY',executionAllowed:false};
        }
        return {...decision,executionAllowed:false};
      }
      // Atomic claim is essential: multiple workers must not sell the same position.
      const claimed = await store.reserveExitOnce({positionId, accountId:policy.accountId, symbol:policy.symbol, reason:decision.trigger, revision:policy.revision, quoteAt:decision.quoteAt, bid:decision.bid});
      return {status:claimed === true ? 'EXIT_RESERVED' : 'ALREADY_RESERVED',reason:decision.trigger,executionAllowed:false};
    }
  });
}
