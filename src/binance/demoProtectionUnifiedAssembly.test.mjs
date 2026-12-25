import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoProtectionUnifiedAssembly} from './demoProtectionUnifiedAssembly.mjs';
test('assembly disabled without database or market reads',async()=>{const r=createDemoProtectionUnifiedAssembly({client:{schema(){throw Error('unexpected');}},quoteFor(){throw Error('unexpected');},trailingBps:200});assert.equal((await r.inspect({})).status,'DISABLED');});
test('invalid trailing configuration rejected',()=>{assert.throws(()=>createDemoProtectionUnifiedAssembly({client:{schema(){}},quoteFor(){},trailingBps:0}));});
