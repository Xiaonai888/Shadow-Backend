import test from 'node:test';
import assert from 'node:assert/strict';
import {assembleDemoDatabaseWorkerEntrypoint} from './demoDatabaseWorkerEntrypointAssembly.mjs';

const fakeClient={schema(){throw Error('DATABASE_MUST_NOT_BE_USED');}};
const opts={client:fakeClient,protectiveSellReadCandidate(){throw Error('CANDIDATE_MUST_NOT_BE_USED');}};
test('default assembly remains inert and preserves existing lifecycle',async()=>{
 const service=assembleDemoDatabaseWorkerEntrypoint({env:{}});
 assert.equal(typeof service.start,'function');
 assert.equal(typeof service.close,'function');
 assert.equal(typeof service.status,'function');
 assert.equal(service.status().state,'IDLE');
 assert.equal(await service.start(),false);
 await service.close();
});
test('explicit trusted candidate is inert with all default staging gates false',async()=>{
 const service=assembleDemoDatabaseWorkerEntrypoint({...opts,env:{}});
 assert.equal(service.status().state,'IDLE');
 assert.equal(await service.start(),false);
 await service.close();
});
test('generic protective hook still accepted without SELL reader',()=>{
 const hook={observe:async()=>({}),revoke(){},drain:async()=>{},diagnostics:()=>({})};
 const service=assembleDemoDatabaseWorkerEntrypoint({protectiveHook:hook});
 assert.equal(typeof service.start,'function');
});
test('conflicting generic hook and SELL reader fail without starting any worker',()=>{
 const hook={observe:async()=>({}),revoke(){},drain:async()=>{},diagnostics:()=>({})};
 assert.throws(()=>assembleDemoDatabaseWorkerEntrypoint({...opts,protectiveHook:hook}),/DUPLICATE_PROTECTIVE_HOOK/);
});
test('missing client or invalid candidate is rejected at trusted boundary',()=>{
 assert.throws(()=>assembleDemoDatabaseWorkerEntrypoint({protectiveSellReadCandidate:()=>null}),/INVALID_SELL_ENTRYPOINT_BINDINGS/);
 assert.throws(()=>assembleDemoDatabaseWorkerEntrypoint({client:fakeClient,protectiveSellReadCandidate:{}}),/INVALID_SELL_ENTRYPOINT_BINDINGS/);
});
test('boolean flags rather than functions are rejected, never treated as approval',()=>{
 assert.throws(()=>assembleDemoDatabaseWorkerEntrypoint({...opts,protectiveSellEnabled:true}),/INVALID_PROTECTIVE_GATES/);
 assert.throws(()=>assembleDemoDatabaseWorkerEntrypoint({...opts,isolatedStaging:true}),/INVALID_PROTECTIVE_GATES/);
});
test('SELL assembly can be constructed with all gates true but never starts automatically',()=>{
 const service=assembleDemoDatabaseWorkerEntrypoint({...opts,protectiveEnabled:()=>true,isolatedStaging:()=>true,protectiveSellEnabled:()=>true,protectiveSellIsolatedStaging:()=>true,env:{}});
 assert.equal(service.status().state,'IDLE');
});
