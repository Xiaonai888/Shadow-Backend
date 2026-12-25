import test from 'node:test';
import assert from 'node:assert/strict';
import {protectionFixture} from './demoProtectionFunctionalFixture.mjs';
for(const [bid,peak,status] of [['97','100','STOP_LOSS_PREVIEW'],['110','110','TAKE_PROFIT_PREVIEW'],['100','100','HOLD_PREVIEW']])test(status,async()=>{const f=protectionFixture({bid,peak,trailing:true});assert.deepEqual(await f.run(),{status:200,body:{status,researchOnly:true,executionAllowed:false}});assert.deepEqual(f.calls,['binance_bot_demo_protection_snapshot','/api/v3/exchangeInfo','/api/v3/ticker/bookTicker','binance_bot_record_trailing_preview']);});
test('disabled flags block all work',async()=>{const f=protectionFixture({trailing:true});f.env.BINANCE_DEMO_PROTECTION_PREVIEW='false';assert.equal((await f.run()).status,503);assert.deepEqual(f.calls,[]);});
