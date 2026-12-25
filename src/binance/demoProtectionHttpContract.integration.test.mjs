import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectionHttpFixture as fixture,input} from './demoProtectionHttpFixture.mjs';

test('real mounted POST reaches scoped snapshot, returns safe exact response',async t=>{
 const f=await fixture(t);const r=await f.request();
 assert.equal(r.status,200);
 assert.deepEqual(r.body,{status:'NOT_FOUND',researchOnly:true,executionAllowed:false});
 assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(r.headers.get('x-shadow-security-gate'),'verified');
 assert.equal(f.calls.rpc,1);assert.deepEqual(f.calls.market,[]);
});
test('rejects request-owned quote and flags before PIN or snapshot',async t=>{
 const f=await fixture(t);
 const r=await f.request({body:{...input,quote:'100',executionAllowed:true}});
 assert.equal(r.status,400);assert.equal(r.body.error,'INVALID_INPUT');
 assert.equal(f.calls.pin,0);assert.equal(f.calls.rpc,0);
});
test('rejects invalid reservation scope before PIN or snapshot',async t=>{
 const f=await fixture(t);
 const r=await f.request({body:{...input,reservationId:'bad'}});
 assert.equal(r.status,400);assert.equal(r.body.error,'INVALID_SCOPE');assert.equal(f.calls.pin,0);
});
test('GET does not invoke preview; no market or snapshot access',async t=>{
 const f=await fixture(t);
 const r=await f.request({method:'GET'});
 assert.equal(r.status,404);assert.equal(f.calls.grant,0);assert.equal(f.calls.pin,0);assert.equal(f.calls.rpc,0);
});
