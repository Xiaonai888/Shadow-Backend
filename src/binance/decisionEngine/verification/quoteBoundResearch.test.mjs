import test from 'node:test';
import assert from 'node:assert/strict';
import { MarketState } from '../market/marketState.mjs';
import { captureResearchMarketSnapshot } from '../runtime/researchMarketSnapshot.mjs';
import { bindResearchProtectiveInput } from '../risk/quoteBoundProtectiveInput.mjs';
import { auditQuoteBoundDecision } from './quoteBoundDecisionAudit.mjs';
import { createQuoteBoundResearchAdapter } from '../runtime/quoteBoundResearchAdapter.mjs';
import { createMarketScanner } from '../runtime/marketScanner.mjs';
import { evaluateResearchDecision } from '../core/decisionPipeline.mjs';
import { analyzeMarket } from '../intelligence/marketIntelligence.mjs';
import { NOW, account, controls, protective, riskConfig, strategyConfig } from './decisionFixtures.mjs';

const accountId = '11111111-1111-4111-8111-111111111111';
const symbol = 'BTCUSDT', interval = '5m', step = 300000;
const marketConfig = { maxAgeMs: 15000, maxSpreadBps: 10, trendGapPercent: 0.1, highAtrPercent: 10 };
const request = { symbol, interval, nowMs: NOW, marketConfig, strategyConfig };
function scoped() {
  return { accountId, account: { ...account, accountId }, controls: { ...controls },
    protective: { ...protective }, riskConfig: { ...riskConfig } };
}
// Synthetic offline observations, no exchange connection or real funds.
function packet({ ask = '100.00', bid = '99.99', quoteAt = NOW - 10, end = NOW - 1 } = {}) {
  const candles = Array.from({ length: 60 }, (_, i) => {
    const close = 100 - (59 - i) * 0.15 + (i % 2 ? 0 : -0.45);
    const closeMs = end - (59 - i) * step;
    return { symbol, interval, closed: true, openMs: closeMs - step + 1, closeMs,
      open: (close - 0.02).toFixed(4), high: (close + 0.1).toFixed(4),
      low: (close - 0.1).toFixed(4), close: close.toFixed(4), volume: i === 59 ? '200' : '100' };
  });
  return { symbol, interval, candles, quote: { symbol, bid, ask, eventMs: quoteAt },
    researchOnly: true, executionAllowed: false };
}
class CountingMarket extends MarketState {
  reads = 0;
  readiness(args) { this.reads++; return super.readiness(args); }
}
function marketFor(options) {
  const market = new CountingMarket({ symbols: [symbol], maxAgeMs: 60000, maxFutureMs: 0 });
  const g = market.connect(), p = packet(options);
  for (const candle of p.candles) market.candle(g, candle, NOW);
  market.quote(g, p.quote, NOW);
  return market;
}
function capture(market = marketFor(), overrides = {}) {
  return captureResearchMarketSnapshot({ ...request, market, ...overrides });
}
function verifiedParts() {
  const snapshot = capture();
  const s = scoped();
  const bound = bindResearchProtectiveInput({ snapshot, protective: s.protective });
  assert.equal(bound.ok, true);
  const analysis = analyzeMarket({ ...request, market: snapshot.analysisMarket, config: marketConfig });
  const decision = evaluateResearchDecision({ analysis, ...s, protective: bound.input, strategyConfig, nowMs: NOW });
  assert.equal(decision.action, 'RESEARCH_CANDIDATE', decision.reason);
  return { snapshot, decision, ...s, protective: bound.input, strategyConfig, nowMs: NOW };
}
function invoke({ scopeFor = () => scoped(), enabled = () => true, market = marketFor(), ...overrides } = {}) {
  return createQuoteBoundResearchAdapter({ scopeFor, enabled })({ ...request, market, ...overrides });
}

test('snapshot captures one immutable, bounded, current closed-candle view', () => {
  const market = marketFor(), s = capture(market);
  assert.equal(s.ok, true);
  assert.equal(s.candleCloseMs, NOW - 1);
  assert.equal(s.exchangeEventVerified, false);
  assert.equal(s.executionAllowed, false);
  assert.equal(s.depthVerified, false);
  assert.equal(market.reads, 1);
  const view = s.analysisMarket.readiness({ ...request, minCandles: 50 });
  assert.equal(view.candles.length, 60);
  assert.ok(Object.isFrozen(view.candles) && Object.isFrozen(view.candles[0]) && Object.isFrozen(view.quote));
  market.disconnect();
  assert.equal(s.analysisMarket.readiness({ ...request, minCandles: 50 }), view);
  assert.equal(s.analysisMarket.readiness({ ...request, nowMs: NOW + 1, minCandles: 50 }).ok, false);
  assert.equal(market.reads, 1);
});

test('snapshot rejects stale quote, stale candle, wide spread, missing actual MarketState', () => {
  assert.equal(capture(marketFor({ quoteAt: NOW - 15001 })).ok, false);
  assert.equal(capture(marketFor({ end: NOW - step - 1 })).ok, false);
  assert.equal(capture(marketFor({ bid: '90' })).ok, false);
  assert.equal(capture({ readiness: () => ({ ok: true }) }).status, 'MARKET_STATE_REQUIRED');
  assert.equal(capture(marketFor(), { marketConfig: { ...marketConfig, maxAgeMs: 15001 } }).ok, false);
  assert.throws(() => marketFor({ ask: '99', bid: '100' }), /CROSSED_QUOTE/);
});

test('protective input uses exact ask, rejects even a sub-floating-point mismatch', () => {
  const snapshot = capture();
  const result = bindResearchProtectiveInput({ snapshot, protective });
  assert.equal(result.ok, true);
  assert.equal(result.input.entryPrice, '100');
  assert.equal(result.plan.executionAllowed, false);
  assert.equal(bindResearchProtectiveInput({ snapshot, protective: { ...protective, entryPrice: '100.000000000000000001' } }).status, 'ENTRY_QUOTE_MISMATCH');
  assert.equal(bindResearchProtectiveInput({ snapshot, protective: { ...protective, feeBps: -1 } }).ok, false);
  assert.equal(bindResearchProtectiveInput({ snapshot, protective: { ...protective, stopPrice: '101' } }).ok, false);
});

test('audit independently recomputes each protective cost field', () => {
  const args = verifiedParts();
  const pass = auditQuoteBoundDecision(args);
  assert.equal(pass.accepted, true);
  assert.equal(pass.executionAllowed, false);
  assert.equal(pass.exchangeEventVerified, false);
  assert.match(pass.decisionId, /^[0-9a-f]{64}$/);
  for (const key of ['entryNotional', 'entryCapital', 'estimatedLoss', 'estimatedReward', 'entryCosts', 'exitStopCosts', 'exitTargetCosts']) {
    const decision = { ...args.decision, protectivePlan: { ...args.decision.protectivePlan, [key]: '0' } };
    assert.equal(auditQuoteBoundDecision({ ...args, decision }).status, 'PROTECTIVE_PLAN_MISMATCH', key);
  }
  assert.equal(auditQuoteBoundDecision({ ...args, protective: { ...args.protective, feeBps: 0 } }).status, 'PROTECTIVE_PLAN_MISMATCH');
});

test('audit rejects wrong account, obsolete policy, closed candle mismatch and stale data', () => {
  const args = verifiedParts();
  for (const patch of [
    { accountId: '22222222-2222-4222-8222-222222222222' },
    { account: { ...args.account, accountId: undefined } },
    { account: { ...args.account, at: NOW - 15001 } },
    { riskConfig: { ...args.riskConfig, version: 'other' } },
    { strategyConfig: { ...strategyConfig, version: 'other' } },
    { nowMs: NOW + 1 },
    { decision: { ...args.decision, candleCloseMs: NOW - step - 1 } },
    { controls: { ...controls, manualStop: true } },
    { account: { ...args.account, available: '1' } },
  ]) assert.equal(auditQuoteBoundDecision({ ...args, ...patch }).accepted, false);
});

test('real market-to-decision pipeline returns only a non-executable research candidate', () => {
  const market = marketFor();
  let scopeReads = 0;
  const result = invoke({ market, scopeFor(context) {
    scopeReads++;
    assert.equal(context.quote.ask, '100.00');
    assert.equal(context.candleCloseMs, NOW - 1);
    assert.ok(Object.isFrozen(context.quote));
    return scoped();
  } });
  assert.equal(result.candidate, 'BUY_CANDIDATE', result.reason);
  assert.equal(result.executionAllowed, false);
  assert.equal(result.exchangeEventVerified, false);
  assert.equal(scopeReads, 1);
  assert.equal(market.reads, 1);
});

test('adapter defaults disabled and blocks stop, async scope, quote mismatch and capital limits', () => {
  let reads = 0;
  const disabled = createQuoteBoundResearchAdapter({ scopeFor: () => { reads++; return scoped(); } });
  assert.equal(disabled({ ...request, market: marketFor() }).reason, 'DISABLED');
  assert.equal(reads, 0);
  let enabled = true;
  assert.equal(invoke({ enabled: () => enabled, scopeFor: () => { enabled = false; return scoped(); } }).reason, 'STOPPED');
  assert.equal(invoke({ scopeFor: () => Promise.reject(Error('offline')) }).reason, 'ASYNC_SCOPE_FORBIDDEN');
  assert.equal(invoke({ market: marketFor({ ask: '100.01' }) }).reason, 'ENTRY_QUOTE_MISMATCH');
  assert.equal(invoke({ scopeFor: () => ({ ...scoped(), account: { ...account, accountId, available: '1' } }) }).candidate, null);
  assert.equal(invoke({ scopeFor: () => ({ ...scoped(), accountId: undefined }) }).candidate, null);
  assert.equal(invoke({ scopeFor: () => ({ ...scoped(), controls: { ...controls, accountSwitchPending: true } }) }).candidate, null);
});

test('existing scanner accepts adapter without new IO, persistence or order permission', async () => {
  let loads = 0;
  const scanner = createMarketScanner({
    dataFor: { async load() { loads++; return packet(); } },
    marketFor: config => new MarketState(config),
    researchFor: createQuoteBoundResearchAdapter({ scopeFor: () => scoped(), enabled: () => true }),
    enabled: () => true, clock: () => NOW,
  });
  const args = { symbols: [symbol], interval, marketConfig, strategyConfig, controls };
  const result = await scanner.scan(args);
  assert.equal(result.status, 'SCAN_COMPLETE');
  assert.equal(result.items[0].status, 'RESEARCH_CANDIDATE', result.items[0].reason);
  assert.equal(result.items[0].executionAllowed, false);
  assert.equal((await scanner.scan(args)).status, 'THROTTLED');
  assert.equal(loads, 1);
});
