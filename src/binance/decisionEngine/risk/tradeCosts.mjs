import { parseDecimal, formatDecimal } from '../core/decimal.mjs';

const SCALE = parseDecimal('1');
const BPS = 10000n;
const ceilDiv = (a, b) => (a + b - 1n) / b;

export function validateCostBps(feeBps, slippageBps) {
  if (![feeBps, slippageBps].every(v => Number.isSafeInteger(v) && v >= 0 && v <= 1000)) {
    throw Error('INVALID_COST_BPS');
  }
  return BigInt(feeBps + slippageBps);
}

/** Exact conservative quote estimates; the values are research estimates, not executable quotes. */
export function estimateTradeCosts({ quantity, entryPrice, stopPrice, takeProfitPrice, feeBps, slippageBps }) {
  const q = parseDecimal(quantity);
  const entry = parseDecimal(entryPrice);
  const stop = parseDecimal(stopPrice);
  const target = parseDecimal(takeProfitPrice);
  if (q <= 0n || entry <= 0n || stop <= 0n || target <= 0n || stop >= entry || target <= entry) {
    throw Error('INVALID_PROTECTIVE_PRICES');
  }
  const combinedBps = validateCostBps(feeBps, slippageBps);
  const entryNotional = ceilDiv(q * entry, SCALE);
  const charge = price => ceilDiv(q * price * combinedBps, SCALE * BPS);
  const entryCharge = charge(entry);
  const stopCharge = charge(stop);
  const targetCharge = charge(target);
  const risk = ceilDiv(q * (entry - stop), SCALE) + entryCharge + stopCharge;
  const grossReward = (q * (target - entry)) / SCALE;
  const netReward = grossReward - entryCharge - targetCharge;
  return Object.freeze({
    entryNotional: formatDecimal(entryNotional),
    entryCapital: formatDecimal(entryNotional + entryCharge),
    estimatedLoss: formatDecimal(risk),
    estimatedReward: formatDecimal(netReward),
    entryCosts: formatDecimal(entryCharge),
    exitStopCosts: formatDecimal(stopCharge),
    exitTargetCosts: formatDecimal(targetCharge),
    costsMode: 'CONSERVATIVE_ESTIMATE',
  });
}
