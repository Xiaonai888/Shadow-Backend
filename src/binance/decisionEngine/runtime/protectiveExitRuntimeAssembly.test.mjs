import test from 'node:test';import assert from 'node:assert/strict';import {createProtectiveExitRuntimeAssembly as create} from './protectiveExitRuntimeAssembly.mjs';
const deps={staging:{run:async()=>{throw Error('unexpected')}},handoff:{run:async()=>{throw Error('unexpected')}},history:{inspect:async()=>{throw Error('unexpected')}}};
test('default disabled',async()=>assert.equal((await create(deps).stage({})).status,'DISABLED'));
test('both switches required',async()=>assert.equal((await create({...deps,enabled:()=>true}).recover({})).status,'DISABLED'));
test('switch exception fails closed',async()=>assert.equal((await create({...deps,enabled:()=>{throw Error('x')}}).stage({})).status,'DISABLED'));
