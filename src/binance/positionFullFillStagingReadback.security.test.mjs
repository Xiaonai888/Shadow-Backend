import test from 'node:test';
import assert from 'node:assert/strict';
import {createPositionFullFillStagingReadback} from './positionFullFillStagingReadback.mjs';
const accountId = '11111111-1111-4111-8111-111111111111';
const reservationId = 'shd_'+'b'.repeat(32);
const scoped={accountId,reservationId};

test('revoke stage permission during async read denies without verifier call', async () => {
  let enabled=true, rpcCount=0;
  const client={schema:()=>({
    from:()=>({select(){return this;},eq(){return this;},async maybeSingle(){enabled=false;return {data:{id:reservationId,account_id:accountId,symbol:'BTCUSDT',side:'BUY',state:'UNKNOWN'}};}}),
    async rpc(){rpcCount++;return {data:true};}
  })};
  const result=await createPositionFullFillStagingReadback({client,enabled:()=>enabled})(scoped);
  assert.equal(result.verified,false);
  assert.equal(rpcCount,0);
});

test('malformed client and thrown database error remain sanitized', async () => {
  const check=createPositionFullFillStagingReadback({client:{schema(){throw Error('private secret');}},enabled:()=>true});
  const result=await check(scoped);
  assert.deepEqual(result,{status:'RECONCILIATION_REQUIRED',verified:false,executionAllowed:false,safeToRelease:false});
  assert.equal(JSON.stringify(result).includes('secret'),false);
});

test('rejects other-account fill summary before RPC', async () => {
  let rpc=0;
  const client={schema:()=>({
    from(name){return {select(){return this;},eq(){return this;},async maybeSingle(){
      return {data:name==='binance_bot_order_reservations'
        ? {id:reservationId,account_id:accountId,symbol:'BTCUSDT',side:'BUY',state:'RECONCILED'}
        : {reservation_id:reservationId,account_id:'22222222-2222-4222-8222-222222222222',
          summary:{status:'FILLED',quantity:'1',quoteQuantity:'10',tradeIds:['1'],fees:{}}}};
    }};},
    async rpc(){rpc++;return {data:true};}
  })};
  const result=await createPositionFullFillStagingReadback({client,enabled:()=>true})(scoped);
  assert.equal(result.verified,false);
  assert.equal(rpc,0);
});
