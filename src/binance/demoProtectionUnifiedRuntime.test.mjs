import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoProtectionUnifiedRuntime} from './demoProtectionUnifiedRuntime.mjs';
const result=status=>({status,researchOnly:true,executionAllowed:false});
test('shared cooldown across modes',async()=>{let now=10000;const r=createDemoProtectionUnifiedRuntime({fixed:{inspect:async()=>result('FIXED')},trailing:{inspect:async()=>result('TRAILING')},enabled:()=>true,clock:()=>now});assert.equal((await r.inspect({})).status,'FIXED');assert.equal((await r.inspect({},{trailingEnabled:true})).status,'COOLDOWN');now+=5000;assert.equal((await r.inspect({},{trailingEnabled:true})).status,'TRAILING');});
test('disabled by default',async()=>{const inspect=()=>{throw Error('unexpected');};const r=createDemoProtectionUnifiedRuntime({fixed:{inspect},trailing:{inspect}});assert.equal((await r.inspect({})).status,'DISABLED');});
test('reject execution permit',async()=>{const inspect=async()=>({executionAllowed:true,researchOnly:true});const r=createDemoProtectionUnifiedRuntime({fixed:{inspect},trailing:{inspect},enabled:()=>true});assert.equal((await r.inspect({})).status,'INVALID_RESULT');});
