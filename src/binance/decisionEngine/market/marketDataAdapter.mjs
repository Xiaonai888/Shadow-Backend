import { intervalMs, symbolOf, timestamp, amount } from './marketTypes.mjs';
import { normalizeClosedCandles } from './closedCandleLoader.mjs';

const SPOT_TESTNET = 'https://testnet.binance.vision';
const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;
const deny = () => Error('TESTNET_MARKET_UNAVAILABLE');

/** On-demand TESTNET-only read adapter: exactly two bounded GETs, no retry, no cache worker. */
export function createMarketDataAdapter({ fetcher = fetch, clock = Date.now } = {}) {
  if (typeof fetcher !== 'function' || typeof clock !== 'function') throw Error('INVALID_MARKET_ADAPTER');
  const read = async (endpoint, params) => {
    const url = `${SPOT_TESTNET}${endpoint}?${new URLSearchParams(params)}`;
    const response = await fetcher(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(8000) });
    if (response?.ok !== true || typeof response.json !== 'function') throw deny();
    return response.json();
  };
  return Object.freeze({
    async load({ symbol, interval, limit = 300 } = {}) {
      if (typeof symbol !== 'string' || !SYMBOL.test(symbol) || !Number.isSafeInteger(limit) || limit < 50 || limit > 300) throw Error('INVALID_MARKET_SCOPE');
      symbolOf(symbol);
      const step = intervalMs(interval);
      const startAt = clock();
      timestamp(startAt);
      const endTime = Math.floor(startAt / step) * step - 1;
      if (endTime < 0) throw Error('NO_CLOSED_CANDLE');
      try {
        const raw = await read('/api/v3/klines', { symbol, interval, endTime: String(endTime), limit: String(limit) });
        const receivedAt = clock();
        timestamp(receivedAt);
        // Reject a boundary crossed mid-request. Never treat a stale series as current.
        if (Math.floor(receivedAt / step) !== Math.floor(startAt / step)) throw Error('CANDLE_BOUNDARY_CHANGED');
        const candles = normalizeClosedCandles({ raw, symbol, interval, nowMs: receivedAt, limit });
        const quoteRaw = await read('/api/v3/ticker/bookTicker', { symbol });
        const quoteAt = clock();
        timestamp(quoteAt);
        if (Math.floor(quoteAt / step) !== Math.floor(startAt / step) ||
            quoteRaw?.symbol !== symbol || typeof quoteRaw.bidPrice !== 'string' ||
            typeof quoteRaw.askPrice !== 'string' || amount(quoteRaw.bidPrice) > amount(quoteRaw.askPrice)) throw deny();
        // bookTicker contains no exchange event timestamp; eventMs is local HTTPS receive time.
        return Object.freeze({ symbol, interval, candles, quote: Object.freeze({
          symbol, bid: quoteRaw.bidPrice, ask: quoteRaw.askPrice, eventMs: quoteAt,
        }), receivedAt: quoteAt, researchOnly: true, executionAllowed: false });
      } catch { throw deny(); }
    },
  });
}
