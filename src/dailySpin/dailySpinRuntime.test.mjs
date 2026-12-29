import test from 'node:test';import assert from 'node:assert/strict';
import {createDailySpinStatusCache} from './dailySpinStatusCache.js';import {createDailySpinRateLimit} from './dailySpinRateLimit.js';import {createDailySpinRuntime} from './dailySpinRuntime.js';
test('coalesce and invalidate',async()=>{let n=0;const c=createDailySpinStatusCache({load:async()=>({n:++n,next_reset_at:new Date(Date.now()+60000).toISOString()})});await Promise.all([c.get('a'),c.get('a')]);assert.equal(n,1);c.invalidate('a');await c.get('a');assert.equal(n,2)});
test('midnight expiry',async()=>{let t=1000,n=0;const c=createDailySpinStatusCache({now:()=>t,load:async()=>({n:++n,next_reset_at:new Date(2000).toISOString()})});await c.get('a');t=2000;await c.get('a');assert.equal(n,2)});
test('rate limit',()=>{let t=0;const allow=createDailySpinRateLimit({now:()=>t});for(let i=0;i<3;i++)assert.equal(allow('a','claim'),true);assert.equal(allow('a','claim'),false);t=10000;assert.equal(allow('a','claim'),true)});
test('disabled claim never calls database',async()=>{const r=createDailySpinRuntime({rpc(){throw Error('unexpected')}});await assert.rejects(r.claim('a','b'),/DISABLED/)});
