import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoProtectiveSellRecoveryAssembly as assemble} from './demoProtectiveSellRecoveryAssembly.mjs';
const options=()=>({client:{schema(){assert.fail('unexpected database access');}},vault:{open(){assert.fail('vault accessed');}},fetcher(){assert.fail('network accessed');}});
test('partial settlement opt-in must be an explicit boolean',()=>{for(const value of ['true',1,null,()=>true])assert.throws(()=>assemble({...options(),partialSellReviewed:value}),/INVALID_SELL_RECOVERY_ASSEMBLY/);});
test('partial review alone does not enable recovery',async()=>{const a=assemble({...options(),partialSellReviewed:true});assert.equal((await a.run({})).status,'DISABLED_OR_BUSY');});
test('partial review cannot bypass either staging gate',async()=>{for(const gates of [{enabled:()=>true},{isolatedStaging:()=>true}]){const a=assemble({...options(),...gates,partialSellReviewed:true});assert.equal((await a.run({})).status,'DISABLED_OR_BUSY');}});
test('revocation is terminal even with all opt-ins',async()=>{const a=assemble({...options(),enabled:()=>true,isolatedStaging:()=>true,partialSellReviewed:true});a.revoke();assert.equal((await a.run({})).status,'DISABLED_OR_BUSY');});
