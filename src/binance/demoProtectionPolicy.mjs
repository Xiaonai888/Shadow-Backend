import {parseProtectionDecimal as dec, formatProtectionDecimal as fmt, PROTECTION_SCALE as S} from './protectionDecimal.mjs';
// SPOT_DEMO only. Reject user-supplied absolute stop/take prices without verified entry basis.
export function buildDemoProtectionPolicy({accountId, symbol, positionId, entryPrice, quantity, stopLossPercent, takeProfitPercent, trailingPercent = null}) {
  if (![accountId, symbol, positionId].every(v => typeof v === 'string' && /^[A-Za-z0-9:_-]{1,80}$/.test(v))) throw new Error('INVALID_IDENTITY');
  if (!/^[A-Z0-9]{5,20}$/.test(symbol)) throw new Error('INVALID_SYMBOL');
  const entry = dec(entryPrice), qty = dec(quantity);
  const sl = dec(stopLossPercent), tp = dec(takeProfitPercent);
  const maxStop = 50n * S, maxTake = 300n * S;
  if (sl < S / 100n || sl > maxStop || tp < S / 100n || tp > maxTake) throw new Error('PROTECTION_PERCENT_OUT_OF_RANGE');
  const trail = trailingPercent === null ? null : dec(trailingPercent);
  if (trail !== null && (trail < S / 100n || trail > sl)) throw new Error('INVALID_TRAILING_PERCENT');
  // Percent inputs are percentages: 2 means 2%, not 200%.
  const stop = entry * (100n * S - sl) / (100n * S);
  const take = entry * (100n * S + tp) / (100n * S);
  if (stop <= 0n || take <= entry) throw new Error('INVALID_PROTECTION_LEVEL');
  return Object.freeze({mode:'SPOT_DEMO', accountId, symbol, positionId, side:'SELL', entryPrice:fmt(entry), quantity:fmt(qty), stopPrice:fmt(stop), takePrice:fmt(take), trailingPercent:trail === null ? null : fmt(trail), peakPrice:fmt(entry), status:'ARMED', revision:0});
}
