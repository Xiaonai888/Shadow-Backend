import test from 'node:test';
import assert from 'node:assert/strict';
import {createPositionFullFillStagingReadback} from './positionFullFillStagingReadback.mjs';

const accountId = '11111111-1111-4111-8111-111111111111';
const reservationId = 'shd_' + 'a'.repeat(32);
const row = {id: reservationId, account_id: accountId, symbol: 'BTCUSDT', side: 'BUY', state: 'UNKNOWN'};
const summary = {status: 'FILLED', quantity: '2.0', quoteQuantity: '100.0',
  tradeIds: ['11', '12'], fees: {BTC: '0.01', USDT: '0.20'}};
const fill = {reservation_id: reservationId, account_id: accountId, summary};
function fixture({reservation = row, record = fill, rpc = true, rpcError = null, enabled = true} = {}) {
  const calls = [];
  const db = {
    from(name) {
      calls.push(['from', name]);
      const query = {
        select(cols) {calls.push(['select', cols]); return this;},
        eq(k, v) {calls.push(['eq', k, v]); return this;},
        async maybeSingle() {return {data: name === 'binance_bot_order_reservations' ? reservation : record, error:null};}
      };
      return query;
    },
    async rpc(name, args) {
      calls.push(['rpc', name, args]);
      return {data: rpc, error: rpcError};
    }
  };
  const check = createPositionFullFillStagingReadback({client:{schema(name) {
    assert.equal(name, 'public'); return db;
  }}, enabled: () => enabled});
  return {check, calls};
}
const scope = {accountId, reservationId};

test('default OFF prevents every database query', async () => {
  const f = fixture({enabled:false});
  assert.equal((await f.check(scope)).status, 'DISABLED');
  assert.equal(f.calls.length, 0);
  assert.equal((await createPositionFullFillStagingReadback() (scope)).executionAllowed, false);
});

test('full-fill SQL verified readback stays observational', async () => {
  const f = fixture();
  assert.deepEqual(await f.check(scope), {status:'FULL_FILL_VERIFIED_READ_ONLY', verified:true,
    executionAllowed:false, safeToRelease:false});
  assert.deepEqual(f.calls.filter(x=>x[0]==='rpc'), [
    ['rpc','binance_bot_verify_position_order',{p_account:accountId,p_reservation:reservationId}]
  ]);
  assert.deepEqual(f.calls.filter(x=>x[0]==='from').map(x=>x[1]), [
    'binance_bot_order_reservations', 'binance_bot_fill_summaries'
  ]);
  assert.equal(f.calls.filter(x=>x[0]==='eq').length, 4);
});

test('SQL verifier false and error are denied', async () => {
  for (const options of [{rpc:false},{rpc:null},{rpc:true,rpcError:{message:'internal'}}]) {
    const f=fixture(options);
    assert.equal((await f.check(scope)).verified, false);
  }
});

test('missing, partial, mismatched, invalid state fail closed before verifier', async () => {
  for (const opts of [
    {reservation:null}, {record:null},
    {reservation:{...row,account_id:'22222222-2222-4222-8222-222222222222'}},
    {reservation:{...row,state:'DRAFT'}},
    {record:{...fill,summary:{...summary,status:'CANCELED'}}},
    {record:{...fill,summary:{...summary,tradeIds:['11','11']}}},
    {record:{...fill,summary:{...summary,quantity:'0'}}},
    {record:{...fill,summary:{...summary,fees:{BTC:0.01}}}}
  ]) {
    const f = fixture(opts);
    assert.equal((await f.check(scope)).verified, false);
    assert.equal(f.calls.filter(x=>x[0]==='rpc').length, 0);
  }
});

test('invalid input blocks before database query', async () => {
  const f=fixture();
  for (const bad of [{accountId:'bad',reservationId}, {accountId,reservationId:'wrong'}, {}]) {
    assert.equal((await f.check(bad)).verified,false);
  }
  assert.equal(f.calls.length,0);
});
