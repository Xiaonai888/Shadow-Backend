import test from 'node:test';import assert from 'node:assert/strict';
import {createDemoProtectionRuntimeGate as create} from './demoProtectionRuntimeGate.mjs';
const safe={status:'HOLD',researchOnly:true,executionAllowed:false};
test('default disabled',async()=>assert.equal((await create().run(()=>safe)).status,'DISABLED'));
test('cooldown and recovery',async()=>{let now=0;const g=create({enabled:()=>true,clock:()=>now});assert.equal(await g.run(()=>safe),safe);assert.equal((await g.run(()=>safe)).status,'COOLDOWN');now=5000;assert.equal(await g.run(()=>safe),safe);});
test('stop during await and concurrent calls',async()=>{let enabled=true;const g=create({enabled:()=>enabled});let release;const p=g.run(()=>new Promise(r=>release=r));assert.equal((await g.run(()=>safe)).status,'BUSY');enabled=false;release(safe);assert.equal((await p).status,'DISABLED');});
test('unsafe output denied',async()=>assert.equal((await create({enabled:()=>true}).run(()=>({executionAllowed:true}))).status,'INVALID_RESULT'));
test('exception denied',async()=>assert.equal((await create({enabled:()=>true}).run(()=>{throw Error();})).status,'RUNTIME_UNAVAILABLE'));
