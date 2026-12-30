import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoProtectiveSellRecoveryAssembly as assemble} from './demoProtectiveSellRecoveryAssembly.mjs';
const options=()=>({client:{schema(){throw Error('unexpected database access');}},vault:{open(){assert.fail('vault accessed');}},fetcher(){assert.fail('network accessed');}});
test('invalid dependencies rejected',()=>{assert.throws(()=>assemble({}),/INVALID_SELL_RECOVERY_ASSEMBLY/);assert.throws(()=>assemble({...options(),enabled:true}),/INVALID_SELL_RECOVERY_ASSEMBLY/);});
test('default disabled and terminal revoke',async()=>{const a=assemble(options());assert.equal((await a.run({})).status,'DISABLED_OR_BUSY');a.revoke();assert.equal((await a.run({})).executionAllowed,false);});
test('both gates required',async()=>{for(const gates of [{enabled:()=>true},{isolatedStaging:()=>true}]){const a=assemble({...options(),...gates});assert.equal((await a.run({})).status,'DISABLED_OR_BUSY');}});
