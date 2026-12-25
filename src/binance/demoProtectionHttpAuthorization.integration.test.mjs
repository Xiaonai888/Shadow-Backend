import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectionHttpFixture as fixture,input} from './demoProtectionHttpFixture.mjs';

test('HTTP denies missing owner session before grant, PIN or data',async t=>{
 const f=await fixture(t);const r=await f.request({session:null});
 assert.equal(r.status,401);assert.equal(f.calls.grant,0);assert.equal(f.calls.pin,0);assert.equal(f.calls.rpc,0);
 assert.equal(r.headers.get('cache-control'),'no-store');
});
test('HTTP denies non-owner even with a grant and PIN',async t=>{
 const f=await fixture(t);const r=await f.request({session:'staff'});
 assert.equal(r.status,403);assert.equal(f.calls.grant,0);assert.equal(f.calls.pin,0);
});
test('HTTP denies missing grant before PIN and data',async t=>{
 const f=await fixture(t);const r=await f.request({grant:false});
 assert.equal(r.status,403);assert.equal(f.calls.grant,1);assert.equal(f.calls.pin,0);assert.equal(f.calls.rpc,0);
});
test('HTTP requires fresh PIN before active-account or snapshot lookup',async t=>{
 const f=await fixture(t);const r=await f.request({body:{...input,pin:'wrong'}});
 assert.equal(r.status,403);assert.equal(f.calls.pin,1);assert.equal(f.calls.active,0);assert.equal(f.calls.rpc,0);
 assert.deepEqual(f.calls.pinPurposes,['binance_protection_preview']);
});
test('HTTP denies mismatched active account without reading snapshot',async t=>{
 const f=await fixture(t,{activeAccount:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'});
 const r=await f.request();assert.equal(r.status,403);assert.equal(f.calls.active,1);assert.equal(f.calls.rpc,0);
});
test('actual security gate denies safe mode before grant/PIN/RPC',async t=>{
 const f=await fixture(t,{safeMode:true});const r=await f.request();
 assert.equal(r.status,503);assert.equal(r.headers.get('x-shadow-security-gate'),'denied');
 assert.equal(f.calls.grant,0);assert.equal(f.calls.pin,0);assert.equal(f.calls.rpc,0);
});
