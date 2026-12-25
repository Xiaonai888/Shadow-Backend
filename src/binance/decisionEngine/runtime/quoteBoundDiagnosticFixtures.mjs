import { createQuoteBoundDiagnosticRuntime } from './quoteBoundDiagnosticRuntime.mjs';
import { NOW, account, controls, protective, riskConfig, strategyConfig } from '../verification/decisionFixtures.mjs';

export const symbol = 'BTCUSDT';
export const interval = '5m';
export const step = 300000;
const accountId = '11111111-1111-4111-8111-111111111111';
const marketConfig = Object.freeze({ maxAgeMs: 15000, maxSpreadBps: 10, trendGapPercent: 0.1, highAtrPercent: 10 });

export const response = (value, status = 200) => ({
  status, ok: status >= 200 && status < 300, json: async () => value,
});
export function candleRows(end = NOW - 1) {
  return Array.from({ length: 60 }, (_, i) => {
    const close = 100 - (59 - i) * 0.15 + (i % 2 ? 0 : -0.45);
    const closeMs = end - (59 - i) * step;
    return [closeMs - step + 1, (close - 0.02).toFixed(4), (close + 0.1).toFixed(4),
      (close - 0.1).toFixed(4), close.toFixed(4), i === 59 ? '200' : '100', closeMs];
  });
}

/** Offline deterministic fixture; never makes external requests. */
export function fixture(overrides = {}) {
  let time = NOW;
  let enabled = true;
  let symbols = [symbol];
  let reads = 0;
  const requests = [];
  const runtime = createQuoteBoundDiagnosticRuntime({
    enabled: () => enabled,
    clock: () => time,
    scopeFor: () => ({ symbols, interval, controls: { ...controls }, marketConfig, strategyConfig }),
    decisionScopeFor: args => {
      reads++;
      return { accountId, account: { ...account, accountId, symbol: args.symbol, at: time },
        controls: { ...controls }, protective: { ...protective, symbol: args.symbol },
        riskConfig: { ...riskConfig } };
    },
    ...overrides,
    fetcher: async (url, options) => {
      const u = new URL(url);
      requests.push({ url: u, options });
      if (overrides.fetcher) return overrides.fetcher(url, options);
      return u.pathname === '/api/v3/klines'
        ? response(candleRows(Math.floor(time / step) * step - 1))
        : response({ symbol: u.searchParams.get('symbol'), bidPrice: '99.99', askPrice: '100.00' });
    },
  });
  return { runtime, requests, reads: () => reads, setEnabled: value => { enabled = value; },
    setSymbols: value => { symbols = value; }, advance: ms => { time += ms; } };
}
