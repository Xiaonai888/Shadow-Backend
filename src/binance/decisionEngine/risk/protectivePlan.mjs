import { symbolOf, intervalMs } from '../market/marketTypes.mjs';
import { estimateTradeCosts } from './tradeCosts.mjs';

/** Protective geometry for a hypothetical BUY candidate. Never submits or authorizes an order. */
export function buildResearchProtectivePlan({ symbol, interval, quantity, entryPrice, stopPrice, takeProfitPrice, feeBps, slippageBps }) {
  const base = { ok: false, executionAllowed: false, researchOnly: true };
  try {
    symbolOf(symbol);
    intervalMs(interval);
    if (!symbol.endsWith('USDT')) return { ...base, reason: 'NOT_SPOT_USDT' };
    const costs = estimateTradeCosts({ quantity, entryPrice, stopPrice, takeProfitPrice, feeBps, slippageBps });
    return Object.freeze({
      ...base, ok: true, reason: 'PROTECTIVE_PREVIEW', symbol, interval,
      entryPrice, stopPrice, takeProfitPrice, quantity, ...costs,
    });
  } catch {
    return Object.freeze({ ...base, reason: 'PROTECTIVE_INPUT_INVALID' });
  }
}
