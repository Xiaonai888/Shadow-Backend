import { MarketState } from '../market/marketState.mjs';
import { amount, intervalMs, symbolOf, timestamp } from '../market/marketTypes.mjs';
import { quoteQuality } from '../intelligence/liquidity.mjs';

const deny = status => Object.freeze({ ok: false, status, researchOnly: true, executionAllowed: false });

/**
 * Capture one bounded server-side MarketState view for both analysis and cost
 * calculation. QuoteStore does not retain exchange-event provenance; the
 * timestamp is suitable only for research, not exchange execution evidence.
 */
export function captureResearchMarketSnapshot({ market, symbol, interval, nowMs, marketConfig } = {}) {
  try {
    if (!(market instanceof MarketState)) return deny('MARKET_STATE_REQUIRED');
    symbolOf(symbol);
    timestamp(nowMs);
    const step = intervalMs(interval);
    const latestClose = Math.floor(nowMs / step) * step - 1;
    const maxAgeMs = marketConfig?.maxAgeMs;
    if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs < 1 || maxAgeMs > 15000)
      return deny('INVALID_QUOTE_AGE_POLICY');

    const ready = market.readiness({ symbol, interval, nowMs, minCandles: 50 });
    if (ready?.ok !== true) return deny(ready?.reason ?? 'MARKET_NOT_READY');
    if (!Array.isArray(ready.candles) || ready.candles.length < 50 || ready.candles.length > 300)
      return deny('INVALID_CANDLE_COUNT');
    const candles = Object.freeze(ready.candles.map(c => Object.freeze({
      symbol: c.symbol, interval: c.interval, openMs: c.openMs, closeMs: c.closeMs,
      open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume, closed: c.closed,
    })));
    if (latestClose < 0 || candles.at(-1).closeMs !== latestClose ||
        candles.some((c, i) => c.symbol !== symbol || c.interval !== interval ||
          c.closed !== true || c.closeMs !== latestClose - (candles.length - 1 - i) * step ||
          c.openMs !== c.closeMs - step + 1 || c.openMs < 0))
      return deny('CANDLE_SCOPE_MISMATCH');

    const quote = Object.freeze({ symbol: ready.quote?.symbol, bid: ready.quote?.bid,
      ask: ready.quote?.ask, eventMs: ready.quote?.eventMs });
    if (amount(quote.ask) < amount(quote.bid)) return deny('CROSSED_QUOTE');
    const quality = quoteQuality({ quote, symbol, nowMs, maxAgeMs, maxSpreadBps: marketConfig.maxSpreadBps });
    if (quality.ok !== true) return deny(quality.reason ?? 'QUOTE_UNAVAILABLE');

    const view = Object.freeze({ ok: true, quote, candles });
    // AnalyzeMarket may only read the captured scope, never a refreshed quote.
    const analysisMarket = Object.freeze({
      readiness(request) {
        if (request?.symbol !== symbol || request.interval !== interval ||
            request.nowMs !== nowMs || !Number.isSafeInteger(request.minCandles) ||
            request.minCandles < 2 || request.minCandles > candles.length)
          return Object.freeze({ ok: false, reason: 'SNAPSHOT_SCOPE_MISMATCH' });
        return view;
      },
    });
    return Object.freeze({ ok: true, status: 'RESEARCH_SNAPSHOT_CAPTURED', symbol, interval,
      nowMs, candleCloseMs: latestClose, quote, quoteTimestampBasis: 'UNVERIFIED_MARKET_STATE_TIME',
      exchangeEventVerified: false, depthVerified: false, analysisMarket,
      researchOnly: true, executionAllowed: false });
  } catch {
    return deny('MARKET_SNAPSHOT_INVALID');
  }
}
