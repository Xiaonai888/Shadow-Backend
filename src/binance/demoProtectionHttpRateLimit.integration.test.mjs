import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectionHttpFixture as fixture,input} from './demoProtectionHttpFixture.mjs';

test('real IP limiter denies seventh anonymous request before session lookup',async t=>{
 const f=await fixture(t);
 for(let i=0;i<6;i++)assert.equal((await f.request({session:null})).status,401);
 const r=await f.request({session:null});
 assert.equal(r.status,429);assert.equal(r.body.error,'PROTECTION_RATE_LIMITED');
 assert.equal(r.headers.get('cache-control'),'no-store');assert.ok(r.headers.get('retry-after'));
 assert.equal(f.calls.session,6);assert.equal(f.calls.pin,0);assert.equal(f.calls.rpc,0);
});
test('real owner limiter denies fourth attempt before grant/PIN verification',async t=>{
 const f=await fixture(t);
 for(let i=0;i<3;i++)assert.equal((await f.request({body:{...input,pin:'wrong'}})).status,403);
 const r=await f.request({body:{...input,pin:'wrong'}});
 assert.equal(r.status,429);assert.equal(r.body.error,'PROTECTION_RATE_LIMITED');
 assert.equal(r.headers.get('cache-control'),'no-store');assert.ok(r.headers.get('retry-after'));
 assert.equal(f.calls.session,4);assert.equal(f.calls.grant,3);assert.equal(f.calls.pin,3);assert.equal(f.calls.rpc,0);
});
test('preview limiter does not block existing runtime status route',async t=>{
 const f=await fixture(t);
 for(let i=0;i<7;i++)await f.request({session:null});
 const r=await f.request({path:'/api/binance/runtime/status',method:'GET'});
 assert.equal(r.status,200);assert.equal(r.body.fixture,true);assert.equal(f.calls.rpc,0);
});
