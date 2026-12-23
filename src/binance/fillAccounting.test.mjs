import test from 'node:test';import assert from 'node:assert/strict';import {reconcileFills} from './fillAccounting.mjs';import {createFillReconciliation} from './fillReconciliation.mjs';import {createFillProbe} from './fillProbe.mjs';
const order={status:'FILLED',orderId:1,symbol:'BTCUSDT',side:'BUY',executedQty:'0.3',cummulativeQuoteQty:'3'};const t={orderId:1,symbol:'BTCUSDT',isBuyer:true,id:1,qty:'0.1',quoteQty:'1',commission:'0.01',commissionAsset:'BNB'};const trades=[t,{...t,id:2,qty:'0.2',quoteQty:'2'}];
test('exact totals and fees',()=>assert.equal(reconcileFills(order,trades).fees.BNB,'0.020000000000000000'));
test('duplicate rejected',()=>assert.throws(()=>reconcileFills(order,[t,t])));
test('missing fill rejected',()=>assert.throws(()=>reconcileFills(order,[t])));
test('open order rejected',()=>assert.throws(()=>reconcileFills({...order,status:'NEW'},trades)));
test('wrong side rejected',()=>assert.throws(()=>reconcileFills(order,[{...t,isBuyer:false},trades[1]])));
test('store failure remains locked',async()=>{const r=createFillReconciliation({client:{schema:()=>({rpc:async()=>({error:true})})},probe:async()=>({order,trades}),credentialsFor:async()=>({})});assert.deepEqual(await r.run({id:'x',account_id:'a'}),{status:'RECONCILIATION_REQUIRED',executionAllowed:false});});
test('testnet probe only',async()=>{const id='shd_'+'a'.repeat(32);const p=createFillProbe({fetcher:async url=>{assert.equal(new URL(url).hostname,'testnet.binance.vision');return {ok:true,json:async()=>url.includes('/myTrades?')?trades:{...order,clientOrderId:id}};}});assert.equal((await p({order:{id,symbol:order.symbol,side:order.side},credentials:{secret:'s',apiKey:'k'}})).trades.length,2);});
