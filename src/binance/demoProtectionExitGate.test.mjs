import test from 'node:test';import assert from 'node:assert/strict';import {createProtectionExitGate as make} from './demoProtectionExitGate.mjs';
const d={positionId:'p',accountId:'a',reason:'STOP_LOSS',revision:1};
test('disabled',async()=>assert.equal((await make({reserve:()=>assert.fail()})(d)).status,'DISABLED'));
test('claim held',async()=>{const r=await make({enabled:()=>true,reserve:async()=>true})(d);assert.equal(r.status,'EXIT_RESERVED_HELD');assert.equal(r.executionAllowed,false)});
test('uncertain claim',async()=>assert.equal((await make({enabled:()=>true,reserve:async()=>{throw Error()}})(d)).status,'RECONCILIATION_REQUIRED'));
test('invalid revision',async()=>assert.equal((await make({enabled:()=>true,reserve:()=>assert.fail()})({...d,revision:-1})).status,'INVALID_SCOPE'));
test('invalid identity',async()=>assert.equal((await make({enabled:()=>true,reserve:()=>assert.fail()})({...d,accountId:{}})).status,'INVALID_SCOPE'));
test('disable during claim',async()=>{let on=true;const run=make({enabled:()=>on,reserve:async()=>{on=false;return true}});assert.equal((await run(d)).status,'RECONCILIATION_REQUIRED')});
