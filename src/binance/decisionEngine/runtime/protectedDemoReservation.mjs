import { orderIntent } from '../../orderIntent.mjs';
import { parseDecimal } from '../core/decimal.mjs';

const reason = status => Object.freeze({ status, executionAllowed: false });
const pricePattern = /^(?:0|[1-9]\d{0,15})(?:\.\d{1,18})?$/;

/**
 * Internal, trusted-server-only atomic reservation + unarmed draft adapter.
 * Not mounted to HTTP and not wired into the existing trading runtime.
 * This is NOT an authorization to submit an exchange order.
 */
export function createProtectedDemoReservation(client) {
  if (typeof client?.schema !== 'function') throw Error('INVALID_PROTECTED_STORE');
  return Object.freeze({
    async reserve({ intent, plan } = {}) {
      let i;
      try {
        i = orderIntent(intent);
        if (i.side !== 'BUY' || plan?.ok !== true || plan.researchOnly !== true ||
            plan.executionAllowed !== false || plan.symbol !== i.symbol ||
            typeof plan.quantity !== 'string' ||
            ![plan.quantity, plan.entryPrice, plan.stopPrice, plan.takeProfitPrice]
              .every(x => typeof x === 'string' && pricePattern.test(x))) {
          return reason('PROTECTION_REQUIRED');
        }
        const q = parseDecimal(plan.quantity);
        const entry = parseDecimal(plan.entryPrice);
        const stop = parseDecimal(plan.stopPrice);
        const target = parseDecimal(plan.takeProfitPrice);
        if (q <= 0n || q !== parseDecimal(i.quantity) ||
            stop <= 0n || entry <= stop || target <= entry) {
          return reason('PROTECTION_MISMATCH');
        }
      } catch {
        return reason('INVALID_PROTECTED_INPUT');
      }
      try {
        const { data, error } = await client.schema('public').rpc(
          'binance_bot_reserve_demo_protected', {
            p_account: i.accountId,
            p_id: i.id,
            p_symbol: i.symbol,
            p_quantity: i.quantity,
            p_entry: plan.entryPrice,
            p_stop: plan.stopPrice,
            p_target: plan.takeProfitPrice,
          }
        );
        if (error) return reason('PROTECTED_RESERVATION_UNAVAILABLE');
        return reason(data === true ? 'DRAFT_RESERVED_NOT_ARMED' : 'PROTECTED_RESERVATION_REJECTED');
      } catch {
        return reason('PROTECTED_RESERVATION_UNAVAILABLE');
      }
    },
  });
}
