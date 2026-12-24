import { intervalMs } from '../market/marketTypes.mjs';

const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;
const WINDOW_MS = 5 * 60 * 1000;
const result = (status, extra = {}) => Object.freeze({ status, researchOnly: true, executionAllowed: false, ...extra });

/**
 * On-demand scanner, not scheduled or connected to execution.
 * Inject EXISTING MarketState as marketFor and EXISTING scanResearchSignal as researchFor.
 * No new strategy, risk decision, order path, or database consumer is created.
 * A stop that arrives during a pending market read prevents data ingestion/research.
 */
export function createMarketScanner({ dataFor, marketFor, researchFor, enabled = () => false, clock = Date.now } = {}) {
  if (typeof dataFor?.load !== 'function' || typeof marketFor !== 'function' ||
      typeof researchFor !== 'function' || typeof enabled !== 'function' || typeof clock !== 'function') {
    throw Error('INVALID_SCANNER_DEPENDENCIES');
  }
  let busy = false;
  let lastStart = null;
  return Object.freeze({
    async scan({ symbols, interval = '5m', marketConfig, strategyConfig, controls } = {}) {
      if (enabled() !== true) return result('DISABLED');
      if (controls?.mode !== 'SPOT_DEMO' || controls.manualStop !== false ||
          controls.entriesPaused !== false || controls.pendingOrder !== false ||
          controls.accountSwitchPending !== false) return result('CONTROL_BLOCKED');
      if (!Array.isArray(symbols) || symbols.length < 1 || symbols.length > 20 ||
          symbols.some(s => typeof s !== 'string' || !SYMBOL.test(s)) ||
          new Set(symbols).size !== symbols.length ||
          !marketConfig || !strategyConfig) return result('INVALID_SCAN_REQUEST');
      try { intervalMs(interval); } catch { return result('INVALID_SCAN_REQUEST'); }
      const now = clock();
      if (!Number.isSafeInteger(now) || now < 0) return result('CLOCK_INVALID');
      if (busy) return result('BUSY');
      if (lastStart !== null && now < lastStart) return result('CLOCK_REGRESSED');
      if (lastStart !== null && now - lastStart < WINDOW_MS) return result('THROTTLED');
      busy = true;
      lastStart = now; // Even failed/stopped scans consume the cooldown. No retry loop.
      try {
        const items = [];
        for (const symbol of symbols) {
          let market;
          try {
            if (enabled() !== true) { items.push(result('STOPPED', { symbol })); break; }
            market = marketFor({ symbols: [symbol], limit: 300, maxAgeMs: 15000, maxFutureMs: 0 });
            const generation = market.connect();
            const packet = await dataFor.load({ symbol, interval, limit: 300 });
            // Network is an async boundary: a manual stop may have arrived while
            // awaiting Testnet. Never ingest/research a response after that stop.
            if (enabled() !== true) { items.push(result('STOPPED', { symbol })); break; }
            if (packet?.symbol !== symbol || packet.interval !== interval ||
                packet.researchOnly !== true || packet.executionAllowed !== false ||
                !Array.isArray(packet.candles) || packet.candles.length < 50 || packet.candles.length > 300 ||
                packet.quote?.symbol !== symbol) throw Error('INVALID_MARKET_PACKET');
            const feedAt = clock();
            if (!Number.isSafeInteger(feedAt) || feedAt < now || feedAt - now >= WINDOW_MS ||
                packet.quote.eventMs > feedAt || feedAt - packet.quote.eventMs > 15000) throw Error('STALE_MARKET_PACKET');
            for (const candle of packet.candles) market.candle(generation, candle, feedAt);
            market.quote(generation, packet.quote, feedAt);
            if (enabled() !== true) { items.push(result('STOPPED', { symbol })); break; }
            const analysis = researchFor({ market, symbol, interval, nowMs: feedAt, marketConfig, strategyConfig });
            if (enabled() !== true) { items.push(result('STOPPED', { symbol })); break; }
            if (analysis?.executionAllowed !== false || analysis.researchOnly !== true ||
                analysis.symbol !== symbol || analysis.interval !== interval) throw Error('INVALID_RESEARCH_RESULT');
            const lastClose = Math.floor(feedAt / intervalMs(interval)) * intervalMs(interval) - 1;
            const candidate = analysis.candidate === 'BUY_CANDIDATE' &&
              analysis.candleCloseMs === lastClose && typeof analysis.strategyId === 'string';
            items.push(result(candidate ? 'RESEARCH_CANDIDATE' : 'WAIT', {
              symbol, interval, reason: typeof analysis.reason === 'string' ? analysis.reason.slice(0, 80) : 'RESEARCH_ONLY',
              candleCloseMs: lastClose,
            }));
          } catch {
            items.push(result('MARKET_UNAVAILABLE', { symbol }));
          } finally {
            try { market?.disconnect?.(); } catch { /* no shared state */ }
          }
        }
        return result('SCAN_COMPLETE', { scanned: items.length, items: Object.freeze(items) });
      } catch { return result('SCAN_UNAVAILABLE'); }
      finally { busy = false; }
    },
  });
}
