import test from 'node:test';
import assert from 'node:assert/strict';
import {auditPositionFullFill} from './positionFullFillAudit.mjs';
const account='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const id='shd_'+'b'.repeat(32);
const reservation={id,account_id:account,symbol:'BTCUSDT',side:'BUY',
  state:'UNKNOWN',quantity:'2'};
const summary={status:'FILLED',quantity:'2.000000000000000000',
  quoteQuantity:'30.000000000000000000',tradeIds:['10','2'],
  fees:{BTC:'0.030000000000000000'}};
const base={reservation_id:id,account_id:account,symbol:'BTCUSDT',side:'BUY',
  commission_asset:'BTC'};
const events=[
  {...base,trade_id:'2',quantity:'1',quote_quantity:'10',commission:'0.01'},
  {...base,trade_id:'10',quantity:'1',quote_quantity:'20',commission:'0.02'},
];
const input={reservation,summary,events};
const run=v=>auditPositionFullFill(v);
test('exact full fill matches but cannot release or execute',()=>{
  const result=run(input);assert.equal(result.consistent,true);
  assert.equal(result.status,'FULL_FILL_ACCOUNTING_MATCH_ONLY');
  assert.equal(result.requiresDatabaseVerification,true);
  assert.equal(result.executionAllowed,false);
  assert.equal(Object.hasOwn(result,'safeToRelease'),false);
});
test('terminal partial CANCELED and EXPIRED are rejected',()=>{
  for (const status of ['CANCELED','EXPIRED','REJECTED','PARTIALLY_FILLED'])
    assert.equal(run({...input,summary:{...summary,status}}).consistent,false);
});
test('partial order with fully matching partial ledger is still rejected',()=>{
  const partial={...summary,quantity:'1',quoteQuantity:'10',tradeIds:['2'],fees:{BTC:'0.01'}};
  assert.equal(run({...input,summary:partial,events:[events[0]]}).consistent,false);
});
test('mismatched summary totals or fees reject',()=>{
  for (const patch of [{quantity:'3'},{quoteQuantity:'29'},{fees:{BTC:'0.02'}},
    {fees:{BTC:'0.03',BNB:'0'}}])
    assert.equal(run({...input,summary:{...summary,...patch}}).consistent,false);
});
test('cross-account and wrong-reservation event reject',()=>{
  for (const patch of [{account_id:'cccccccc-cccc-cccc-cccc-cccccccccccc'},
    {reservation_id:'shd_'+'c'.repeat(32)},{symbol:'ETHUSDT'},{side:'SELL'}])
    assert.equal(run({...input,events:[{...events[0],...patch},events[1]]}).consistent,false);
});
test('duplicate trade id, wrong ID order and missing events reject',()=>{
  assert.equal(run({...input,events:[events[0],{...events[1],trade_id:'2'}]}).consistent,false);
  assert.equal(run({...input,summary:{...summary,tradeIds:['2','10']}}).consistent,false);
  assert.equal(run({...input,events:[]}).consistent,false);
});
test('negative fee, malformed decimals and null fail closed',()=>{
  assert.equal(run({...input,events:[{...events[0],commission:'-1'},events[1]]}).consistent,false);
  assert.equal(run({...input,summary:{...summary,quantity:'1e2'}}).consistent,false);
  assert.equal(run(null).consistent,false);
});
test('replay of matching immutable data is stable and makes no writes',()=>{
  const a=run(input),b=run(input);
  assert.deepEqual(a,b);assert.equal(Object.isFrozen(a),true);
});
