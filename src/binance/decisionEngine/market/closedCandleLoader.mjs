import { intervalMs, symbolOf, timestamp } from './marketTypes.mjs';
import { amount } from './marketTypes.mjs';

/** Strict read-only Binance Spot TESTNET kline normalizer; no live candles. */
export function normalizeClosedCandles({ raw, symbol, interval, nowMs, limit = 300 } = {}) {
  symbolOf(symbol);
  const step = intervalMs(interval);
  timestamp(nowMs);
  if (!Number.isSafeInteger(limit) || limit < 50 || limit > 300 || !Array.isArray(raw) || raw.length < 1 || raw.length > limit) {
    throw Error('INVALID_CANDLE_BATCH');
  }
  const expectedClose = Math.floor(nowMs / step) * step - 1;
  if (expectedClose < 0) throw Error('NO_CLOSED_CANDLE');
  let lastOpen = null;
  const candles = raw.map(row => {
    if (!Array.isArray(row) || row.length < 7) throw Error('INVALID_KLINE');
    const [openMs, open, high, low, close, volume, closeMs] = row;
    timestamp(openMs);
    timestamp(closeMs);
    if (openMs % step !== 0 || closeMs !== openMs + step - 1 || closeMs >= nowMs || closeMs > expectedClose ||
        (lastOpen !== null && openMs !== lastOpen + step)) throw Error('KLINE_SEQUENCE_INVALID');
    const o = amount(open), h = amount(high), l = amount(low), c = amount(close);
    amount(volume, true);
    if (h < o || h < c || l > o || l > c || h < l) throw Error('INVALID_KLINE_PRICE');
    lastOpen = openMs;
    return Object.freeze({ symbol, interval, openMs, closeMs, open, high, low, close, volume, closed: true });
  });
  if (candles.at(-1).closeMs !== expectedClose) throw Error('LATEST_CANDLE_MISSING');
  return Object.freeze(candles);
}
