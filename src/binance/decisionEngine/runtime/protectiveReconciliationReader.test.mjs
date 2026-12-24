import test from 'node:test';
import assert from 'node:assert/strict';
import { createProtectiveReconciliationReader } from './protectiveReconciliationReader.mjs';

const scope = { accountId: '12345678-1234-1234-1234-123456789abc', reservationId: `shd_${'a'.repeat(32)}`, symbol: 'BTCUSDT' };
const nowMs = Date.UTC(2026, 11, 24);
const rows = {
  binance_bot_protective_drafts: { account_id: scope.accountId, reservation_id: scope.reservationId, symbol: scope.symbol, entry_price: '100', stop_price: '95', target_price: '115' },
  binance_bot_order_reservations: { id: scope.reservationId, account_id: scope.accountId, symbol: scope.symbol, side: 'BUY', quantity: '1', state: 'RECONCILED' },
  binance_bot_fill_summaries: { reservation_id: scope.reservationId, account_id: scope.accountId, summary: { status: 'FILLED', quantity: '1', quoteQuantity: '100', tradeIds: ['5'] } },
  binance_bot_positions: { account_id: scope.accountId, symbol: scope.symbol, quantity: '0.999', base_asset: 'BTC', quote_asset: 'USDT', last_executed_at: '2026-12-24T00:00:00Z', last_trade_id: '5' },
};
function fake({ failure, rpc = true } = {}) {
  const calls = [];
  const client = { schema(schema) {
    assert.equal(schema, 'public');
    return {
      from(table) {
        const state = { filters: [] }; calls.push(['from', table]);
        const q = {
          select(columns) { assert(!columns.includes('*')); return q; },
          eq(k, v) { state.filters.push([k,v]); return q; },
          limit(n) { assert.equal(n, 1); return q; },
          async maybeSingle() {
            assert(state.filters.some(([k,v]) => k === 'account_id' && v === scope.accountId));
            if (failure === table) return { data: null, error: { code: 'DB_ERROR' } };
            return { data: rows[table] ?? null, error: null };
          },
        }; return q;
      },
      async rpc(name, args) {
        calls.push(['rpc', name]);
        assert.equal(name, 'binance_bot_verify_position_order');
        assert.equal(args.p_account, scope.accountId);
        return { data: rpc, error: null };
      },
    };
  } }; return { client, calls };
}

test('reads exactly four scoped, bounded records and reuses existing verifier once', async () => {
  const f = fake();
  const result = await createProtectiveReconciliationReader(f.client, { clock: () => nowMs }).preview(scope);
  assert.equal(result.status, 'FILL_EVIDENCE_PREVIEW_ONLY');
  assert.equal(result.executionAllowed, false);
  assert.equal(f.calls.filter(([k]) => k === 'from').length, 4);
  assert.deepEqual(f.calls.filter(([k]) => k === 'rpc'), [['rpc', 'binance_bot_verify_position_order']]);
});

test('invalid scope makes no queries; storage failure stops without verification', async () => {
  const f = fake({ failure: 'binance_bot_fill_summaries' });
  const reader = createProtectiveReconciliationReader(f.client, { clock: () => nowMs });
  assert.equal((await reader.preview({ ...scope, symbol: 'BTCEUR' })).status, 'INVALID_SCOPE');
  assert.equal(f.calls.length, 0);
  assert.equal((await reader.preview(scope)).status, 'EVIDENCE_READ_UNAVAILABLE');
  assert.equal(f.calls.filter(([k]) => k === 'rpc').length, 0);
});

test('false independent ledger verification blocks the preview', async () => {
  const f = fake({ rpc: false });
  assert.equal((await createProtectiveReconciliationReader(f.client, { clock: () => nowMs }).preview(scope)).status, 'LEDGER_NOT_VERIFIED');
});
