import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateTradeCosts } from '../risk/tradeCosts.mjs';
import { buildResearchProtectivePlan } from '../risk/protectivePlan.mjs';
import { evaluateResearchRisk } from '../risk/riskEngine.mjs';
import { evaluateResearchDecision } from './decisionPipeline.mjs';

const nowMs = 1800000000000;
const protective = { symbol: 'BTCUSDT', interval: '5m', quantity: '1', entryPrice: '100', stopPrice: '95', takeProfitPrice: '115', feeBps: 10, slippageBps: 10 };
const account = { mode: 'SPOT_DEMO', symbol: 'BTCUSDT', at: nowMs, equity: '1000', available: '900', exposure: '0', dailyLoss: '0', openPositions: 0 };
const riskConfig = { scope: 'spot_demo', version: 'review-1', maxPositions: 3, maxPositionFraction: '0.2', maxExposureFraction: '0.5', maxLossFraction: '0.05', maxDailyLossFraction: '0.1', minRewardRisk: '2' };
const controls = { mode: 'SPOT_DEMO', manualStop: false, entriesPaused: false, pendingOrder: false, accountSwitchPending: false };
const strategyConfig = { version: 'review-strategy', maxSignalAgeMs: 30000, minRsi: 45, maxRsi: 80, minRoc: 0.1, minRelativeVolume: 1 };
const analysis = { symbol: 'BTCUSDT', interval: '5m', nowMs, status: 'ANALYZED', quote: { ok: true }, regime: { regime: 'UP' }, features: { ok: true, symbol: 'BTCUSDT', interval: '5m', closeMs: nowMs - 1, close: 100, ema12: 99, ema26: 98, ema50: 97, rsi14: 60, roc10: 1, relativeVolume20: 1.5 } };

test('cost arithmetic is fixed point and conservative', () => {
  const result = estimateTradeCosts(protective);
  assert.equal(result.entryNotional, '100');
  assert.equal(result.entryCosts, '0.2');
  assert.equal(result.estimatedLoss, '5.39');
  assert.equal(result.estimatedReward, '14.57');
  assert.throws(() => estimateTradeCosts({ ...protective, feeBps: 1001 }), /INVALID_COST_BPS/);
  assert.throws(() => estimateTradeCosts({ ...protective, stopPrice: '100' }), /INVALID_PROTECTIVE_PRICES/);
});

test('protective geometry is USDT demo research only', () => {
  const good = buildResearchProtectivePlan(protective);
  assert.equal(good.ok, true);
  assert.equal(good.executionAllowed, false);
  assert.equal(buildResearchProtectivePlan({ ...protective, symbol: 'BTCEUR' }).ok, false);
});

test('risk rejects stale, excessive loss, low reward, and position cap', () => {
  const plan = buildResearchProtectivePlan(protective);
  assert.equal(evaluateResearchRisk({ plan, account, config: riskConfig, nowMs }).ok, true);
  assert.equal(evaluateResearchRisk({ plan, account: { ...account, at: nowMs - 15001 }, config: riskConfig, nowMs }).reason, 'ACCOUNT_SNAPSHOT_STALE');
  assert.equal(evaluateResearchRisk({ plan, account, config: { ...riskConfig, maxLossFraction: '0.001' }, nowMs }).reason, 'TRADE_LOSS_LIMIT');
  assert.equal(evaluateResearchRisk({ plan, account, config: { ...riskConfig, minRewardRisk: '3' }, nowMs }).reason, 'REWARD_RISK_TOO_LOW');
  assert.equal(evaluateResearchRisk({ plan, account: { ...account, openPositions: 3 }, config: riskConfig, nowMs }).reason, 'POSITION_LIMIT');
  assert.equal(evaluateResearchRisk({ plan, account: { ...account, dailyLoss: '98' }, config: riskConfig, nowMs }).reason, 'DAILY_LOSS_LIMIT');
});

test('research pipeline never grants execution and blocks missing controls', () => {
  const request = { analysis, strategyConfig, riskConfig, account, protective, controls, nowMs };
  const valid = evaluateResearchDecision(request);
  assert.equal(valid.action, 'RESEARCH_CANDIDATE');
  assert.equal(valid.executionAllowed, false);
  assert.equal(valid.protectivePlan.executionAllowed, false);
  for (const key of ['manualStop', 'entriesPaused', 'pendingOrder', 'accountSwitchPending']) {
    const blocked = evaluateResearchDecision({ ...request, controls: { ...controls, [key]: true } });
    assert.equal(blocked.action, 'WAIT');
    assert.equal(blocked.reason, 'CONTROL_BLOCKED_OR_UNKNOWN');
  }
  assert.equal(evaluateResearchDecision({ ...request, controls: undefined }).action, 'WAIT');
  assert.equal(evaluateResearchDecision({ ...request, protective: { ...protective, symbol: 'ETHUSDT' } }).reason, 'PROTECTIVE_SCOPE_MISMATCH');
  assert.equal(evaluateResearchDecision({ ...request, nowMs: nowMs + 30001 }).action, 'WAIT');
});
