import test from 'node:test';
import assert from 'node:assert/strict';
import {riskRuntimeScope} from './demoRiskRuntimeScope.mjs';
const intent={accountId:'12345678-1234-1234-1234-123456789abc',id:'shd_'+'a'.repeat(32),symbol:'BTCUSDT',side:'BUY',quantity:'0.001'};
test('scope strips unrelated fields and is immutable',()=>{const scope=riskRuntimeScope({...intent,secret:'not forwarded'});assert.deepEqual(scope,intent);assert.ok(Object.isFrozen(scope));});
test('reject malformed order scope',()=>{for(const patch of [{id:'wrong'},{accountId:'wrong'},{symbol:'BTCUSD'},{side:'HOLD'},{quantity:1},{quantity:'1e-3'},{quantity:'0.000'}])assert.throws(()=>riskRuntimeScope({...intent,...patch}));});
