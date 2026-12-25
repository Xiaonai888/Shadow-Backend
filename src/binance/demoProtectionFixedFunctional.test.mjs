import test from 'node:test';
import assert from 'node:assert/strict';
import {protectionFixture} from './demoProtectionFunctionalFixture.mjs';
for(const [bid,status] of [['89','STOP_LOSS_RECEIPT_PREVIEW'],['110','TAKE_PROFIT_RECEIPT_PREVIEW'],['100','HOLD_RECEIPT_PREVIEW']])test(status,async()=>{const f=protectionFixture({bid});assert.deepEqual(await f.run(),{status:200,body:{status,researchOnly:true,executionAllowed:false}});assert.deepEqual(f.calls,['binance_bot_demo_protection_snapshot','/api/v3/exchangeInfo','/api/v3/ticker/bookTicker']);});
test('PIN denial performs no RPC or market call',async()=>{const f=protectionFixture({pinOk:false});assert.equal((await f.run()).status,403);assert.deepEqual(f.calls,[]);});
test('HTTP 451 cannot yield a trigger',async()=>{const f=protectionFixture({quoteStatus:451});const r=await f.run();assert.equal(r.body.executionAllowed,false);assert.equal(r.body.status,'MONITOR_UNAVAILABLE');});
