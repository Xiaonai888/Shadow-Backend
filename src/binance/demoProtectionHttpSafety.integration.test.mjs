import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectionHttpFixture as fixture} from './demoProtectionHttpFixture.mjs';

test('preview disabled blocks before auth or database costs',async t=>{
 const f=await fixture(t,{previewEnabled:false});
 const r=await f.request();
 assert.equal(r.status,503);assert.deepEqual(r.body,{error:'DISABLED',researchOnly:true,executionAllowed:false});
 assert.equal(f.calls.session,0);assert.equal(f.calls.rpc,0);assert.deepEqual(f.calls.market,[]);
});
test('demo kill switch blocks preview even when preview flag is on',async t=>{
 const f=await fixture(t,{demoEnabled:false});
 const r=await f.request();
 assert.equal(r.status,503);assert.equal(r.body.executionAllowed,false);assert.equal(f.calls.session,0);
});
test('stale snapshot cannot obtain a Testnet quote',async t=>{
 const f=await fixture(t,{snapshotStatus:'ARMED_SNAPSHOT',snapshotAge:6000});
 const r=await f.request();assert.deepEqual(r.body,{status:'SNAPSHOT_STALE',researchOnly:true,executionAllowed:false});
 assert.equal(f.calls.rpc,1);assert.deepEqual(f.calls.market,[]);
});
test('armed snapshot + concrete quote adapter produces research-only stop receipt',async t=>{
 const f=await fixture(t,{snapshotStatus:'ARMED_SNAPSHOT',bid:'89',ask:'90'});
 const r=await f.request();
 assert.equal(r.status,200);assert.deepEqual(r.body,{status:'STOP_LOSS_RECEIPT_PREVIEW',researchOnly:true,executionAllowed:false});
 assert.deepEqual(f.calls.market,['/api/v3/exchangeInfo','/api/v3/ticker/bookTicker']);assert.equal(f.calls.rpc,1);
});
test('market failure never submits orders or exposes snapshot fields',async t=>{
 const f=await fixture(t,{snapshotStatus:'ARMED_SNAPSHOT',marketFailure:true});
 const r=await f.request();assert.deepEqual(r.body,{status:'MONITOR_UNAVAILABLE',researchOnly:true,executionAllowed:false});
 assert.deepEqual(f.calls.market,['/api/v3/exchangeInfo']);
});
test('concurrent HTTP request is busy; no duplicate snapshot lookup',async t=>{
 let entered,release;const started=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
 const f=await fixture(t,{beforeSnapshot:async()=>{entered();await wait;}});
 const first=f.request();
 try{
  await Promise.race([started,first.then(()=>{throw Error('FIRST_REQUEST_FINISHED_BEFORE_SNAPSHOT');})]);
  const r=await f.request();assert.equal(r.status,429);assert.equal(r.body.error,'BUSY');assert.equal(f.calls.rpc,1);
 }finally{release();await first;}
 assert.equal(f.calls.rpc,1);
});
