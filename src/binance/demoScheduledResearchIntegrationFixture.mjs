// Offline integration fixture only. Never import from a production host.
import assert from 'node:assert/strict';
import { assembleDemoScheduledResearch } from './demoScheduledResearchAssembly.mjs';
import { NOW, controls, protective, riskConfig, strategyConfig } from './decisionEngine/verification/decisionFixtures.mjs';

const id = '11111111-1111-4111-8111-111111111111';
const symbol = 'BTCUSDT';
export const slotMs = 300000;
export const completeCalls = Object.freeze([
  'claim', 'policy', 'ledger', 'credentials', 'vault', 'balance', 'policy', 'candles', 'quote'
]);
// Mirror the HTTP response shape used by the strict market probe transport.
const response = value => ({ ok: true, status: 200, json: async () => value });
export const flush = () => new Promise(resolve => setImmediate(resolve));

export function scheduledResearchFixture({
  claimed = new Set(), denyClaim = false, claimError = false,
  onBalance, disabled = false, stalePolicy = false
} = {}) {
  let now = NOW, accountOn = true, timer;
  let registered = 0, removed = 0;
  const calls = [];
  const secret = Buffer.alloc(32, 17).toString('base64');
  const env = {
    SHADOW_BINANCE_SCHEDULE_ENABLED: disabled ? 'false' : 'true',
    SHADOW_BINANCE_WORKER_ENABLED: disabled ? 'false' : 'true',
    SHADOW_BINANCE_DEMO_ENABLED: disabled ? 'false' : 'true',
    SHADOW_BINANCE_WORKER_SECRET: secret
  };
  const client = { schema(name) {
    assert.equal(name, 'public');
    return {
      async rpc(name, params) {
        if (name === 'binance_bot_claim_demo_tick') {
          calls.push('claim');
          assert.equal(params.p_time, Math.floor(now / slotMs) * slotMs);
          if (claimError) return { data: null, error: { message: 'offline' } };
          if (denyClaim || claimed.has(params.p_time)) return { data: false, error: null };
          claimed.add(params.p_time);
          return { data: true, error: null };
        }
        assert.equal(name, 'binance_bot_research_account_ledger_snapshot');
        calls.push('ledger');
        assert.deepEqual(params, { p_account: id });
        return { data: { accountId: id, mode: 'SPOT_DEMO', status: 'LEDGER_READY',
          at: now, researchOnly: true, executionAllowed: false, databaseEnabled: true,
          pending: false, maxDailyLoss: '100', dailyPnl: '0', positions: [] }, error: null };
      },
      from(name) {
        assert.equal(name, 'binance_bot_accounts');
        return { select() { return this; }, eq(key, value) {
          assert.equal(key, 'id'); assert.equal(value, id); return this;
        }, async maybeSingle() {
          calls.push('credentials');
          return { data: { id, connected: true, credentials: 'offline-fixture' }, error: null };
        } };
      }
    };
  } };
  const vault = { open(accountId) {
    assert.equal(accountId, id); calls.push('vault');
    return { apiKey: 'offline-key', secret: 'offline-secret' };
  } };
  const policyFor = ({ accountId }) => {
    assert.equal(accountId, id); calls.push('policy');
    return { accountId: id, controlsAt: now - (stalePolicy ? 15001 : 0),
      revision: 'offline-scheduler-fixture-v1', researchOnly: true, executionAllowed: false,
      batch: { symbols: [symbol], interval: '5m', controls: { ...controls },
        marketConfig: { maxAgeMs: 15000, maxSpreadBps: 10, trendGapPercent: 0.1, highAtrPercent: 10 },
        strategyConfig: { ...strategyConfig } }, riskConfig: { ...riskConfig },
      protectivePlans: [{ ...protective }] };
  };
  const fetcher = async (url, opts) => {
    const u = new URL(url);
    assert.equal(u.origin, 'https://testnet.binance.vision');
    assert.equal(opts.method, 'GET');
    assert.equal(opts.redirect, 'error');
    if (u.pathname === '/api/v3/account') {
      calls.push('balance');
      await onBalance?.({ stop: () => { accountOn = false; } });
      return response({ accountType: 'SPOT', canTrade: true,
        balances: [{ asset: 'USDT', free: '1000', locked: '0' }] });
    }
    assert.equal(u.searchParams.get('symbol'), symbol);
    if (u.pathname === '/api/v3/klines') {
      calls.push('candles');
      return response(Array.from({ length: 60 }, (_, i) => {
        const close = 100 - (59 - i) * .15 + (i % 2 ? 0 : -.45);
        const end = now - 1 - (59 - i) * slotMs;
        return [end - slotMs + 1, (close - .02).toFixed(4), (close + .1).toFixed(4),
          (close - .1).toFixed(4), close.toFixed(4), i === 59 ? '200' : '100', end];
      }));
    }
    assert.equal(u.pathname, '/api/v3/ticker/bookTicker'); calls.push('quote');
    return response({ symbol, bidPrice: '99.99', askPrice: '100.00' });
  };
  const { host, scheduler } = assembleDemoScheduledResearch({
    client, vault, accountId: id, policyFor, accountEnabled: ({ accountId }) => {
      assert.equal(accountId, id); return accountOn;
    }, env, clock: () => now, fetcher,
    setTimer(callback, ms) {
      assert.equal(ms, slotMs); assert.equal(timer, undefined);
      registered++; timer = callback; return 1;
    },
    clearTimer(handle) {
      assert.equal(handle, 1); removed++; timer = undefined;
    }
  });
  return { host, scheduler, env, calls, claimed,
    advance: (ms = slotMs) => { now += ms; },
    fire: () => { assert.equal(typeof timer, 'function'); timer(); },
    timerCallback: () => timer,
    stopAccount: () => { accountOn = false; },
    timerCounts: () => ({ registered, removed }),
    request: () => ({ method: 'POST', authorization: 'Bearer ' + secret,
      body: { mode: 'SPOT_DEMO', scheduledTime: Math.floor(now / slotMs) * slotMs } })
  };
}
