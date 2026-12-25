// Offline test fixture only. Never used by the CLI.
import assert from 'node:assert/strict';
import { controls, protective, riskConfig, strategyConfig } from './decisionEngine/verification/decisionFixtures.mjs';
export const accountId = '11111111-1111-4111-8111-111111111111';
export const now = 1800000000000;
export const ledger = () => ({ accountId, mode: 'SPOT_DEMO', status: 'LEDGER_READY',
  at: now, researchOnly: true, executionAllowed: false, databaseEnabled: true,
  pending: false, maxDailyLoss: '100', dailyPnl: '0', positions: [] });
export const policy = () => ({ accountId, controlsAt: now, revision: 'offline-preflight',
  researchOnly: true, executionAllowed: false,
  batch: { symbols: ['BTCUSDT'], interval: '5m', controls: { ...controls },
    marketConfig: { maxAgeMs: 15000, maxSpreadBps: 10, trendGapPercent: 0.1, highAtrPercent: 10 },
    strategyConfig: { ...strategyConfig } }, riskConfig: { ...riskConfig },
  protectivePlans: [{ ...protective }] });

export function preflightFixture({ ledgerData = ledger(), policyData = policy(),
  ledgerError = null, policyError = null, clock = () => now } = {}) {
  const calls = [];
  function rpc(scope, expected, data, error) {
    return async (name, args) => {
      assert.equal(name, expected);
      assert.deepEqual(args, { p_account: accountId });
      calls.push(scope);
      return { data, error };
    };
  }
  const client = {
    schema(name) {
      assert.equal(name, 'public');
      return { rpc: rpc('ledger', 'binance_bot_research_account_ledger_snapshot', ledgerData, ledgerError) };
    },
    rpc: rpc('policy', 'binance_bot_read_research_policy', policyData, policyError)
  };
  return { options: { client, accountId, clock }, calls };
}
