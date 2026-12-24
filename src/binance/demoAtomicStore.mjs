import { orderIntent } from './orderIntent.mjs';
import { createProtectedDemoReservation } from './decisionEngine/runtime/protectedDemoReservation.mjs';
import { createProtectiveExitReservation } from './decisionEngine/runtime/protectiveExitReservation.mjs';

/**
 * Default production store is protective-only. No generic BUY/SELL fallback.
 * This is an internal reservation adapter, not authorization to submit orders.
 */
export function createDemoAtomicStore(client, { quoteFor, clock = Date.now } = {}) {
  // Validate at call time so a disabled runtime can be constructed without a DB client.
  return Object.freeze({
    async reserve(input) {
      const intent = orderIntent(input);
      const protection = input?.protection;
      if (typeof client?.schema !== 'function' || !protection ||
          typeof protection !== 'object' || Array.isArray(protection)) return false;
      if (intent.side === 'BUY' && protection.kind === 'ENTRY_DRAFT') {
        const r = await createProtectedDemoReservation(client).reserve({ intent, plan: protection.plan });
        return r.status === 'DRAFT_RESERVED_NOT_ARMED';
      }
      if (intent.side === 'SELL' && protection.kind === 'EXIT_TRIGGER') {
        const r = await createProtectiveExitReservation(client, {quoteFor,clock}).reserve({
          accountId: intent.accountId,
          entryReservationId: protection.entryReservationId,
          symbol: intent.symbol,
          decisionId: intent.decisionId,
          quantity: intent.quantity,
          trigger: protection.trigger,
          observedBid: protection.observedBid,
          quoteEventMs: protection.quoteEventMs,
          nowMs: protection.nowMs,
          preview: protection.preview,
          controls: protection.controls,
        });
        return r.status === 'EXIT_RESERVED_NOT_SUBMITTED' && r.reservationId === intent.id;
      }
      return false;
    }
  });
}
