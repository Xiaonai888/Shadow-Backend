import test from 'node:test';import assert from 'node:assert/strict';
import {createDemoProtectionRuntime} from './demoProtectionRuntimeAssembly.mjs';
const scope={accountId:'12345678-1234-1234-1234-123456789abc',reservationId:'shd_'+'a'.repeat(32),symbol:'BTCUSDT'};
test('disabled assembly never calls database or quote',async()=>{const runtime=createDemoProtectionRuntime({client:{schema(){throw Error('unexpected');}},quoteFor(){throw Error('unexpected');}});assert.equal((await runtime.inspect(scope)).status,'DISABLED');});
test('database failure never fetches quote',async()=>{let calls=0;const runtime=createDemoProtectionRuntime({client:{schema:()=>({rpc:async()=>({error:Error('offline')})})},enabled:()=>true,quoteFor(){calls++;}});assert.equal((await runtime.inspect(scope)).status,'SNAPSHOT_UNAVAILABLE');assert.equal(calls,0);});
