import { parseDecimal, formatDecimal } from '../core/decimal.mjs';
import { buildResearchProtectivePlan } from './protectivePlan.mjs';

const deny = status => Object.freeze({ ok: false, status, researchOnly: true, executionAllowed: false });

/**
 * The preloaded, trusted policy supplies quantity, stop, target, fees and
 * slippage. Do not silently move a stop/target to fit a changed market price.
 * Require exact decimal equivalence with the captured hypothetical BUY ask.
 */
export function bindResearchProtectiveInput({ snapshot, protective } = {}) {
  try {
    if (snapshot?.ok !== true || snapshot.researchOnly !== true ||
        snapshot.executionAllowed !== false || snapshot.exchangeEventVerified !== false ||
        snapshot.quote?.symbol !== snapshot.symbol || protective?.symbol !== snapshot.symbol ||
        protective.interval !== snapshot.interval) return deny('PROTECTIVE_SCOPE_MISMATCH');

    const ask = parseDecimal(snapshot.quote.ask);
    if (ask <= 0n || parseDecimal(protective.entryPrice) !== ask)
      return deny('ENTRY_QUOTE_MISMATCH');

    const input = Object.freeze({
      symbol: snapshot.symbol, interval: snapshot.interval,
      quantity: formatDecimal(parseDecimal(protective.quantity)),
      entryPrice: formatDecimal(ask),
      stopPrice: formatDecimal(parseDecimal(protective.stopPrice)),
      takeProfitPrice: formatDecimal(parseDecimal(protective.takeProfitPrice)),
      feeBps: protective.feeBps, slippageBps: protective.slippageBps,
    });
    const plan = buildResearchProtectivePlan(input);
    if (plan.ok !== true) return deny(plan.reason ?? 'PROTECTIVE_INPUT_INVALID');
    return Object.freeze({ ok: true, status: 'QUOTE_BOUND_PROTECTIVE_INPUT', input, plan,
      researchOnly: true, executionAllowed: false });
  } catch {
    return deny('PROTECTIVE_INPUT_INVALID');
  }
}
