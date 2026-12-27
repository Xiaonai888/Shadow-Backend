import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectionHttpFixture,input} from './demoProtectionHttpFixture.mjs';

test('spoofed owner headers do not replace authenticated owner session',async t=>{
 const f=await createProtectionHttpFixture(t);
 const result=await f.request({session:null,headers:{'x-owner-role':'owner','x-admin-id':'fixture-owner-id'}});
 assert.equal(result.status,401);
 assert.equal(f.calls.grant,0);
 assert.equal(f.calls.pin,0);
 assert.equal(f.calls.rpc,0);
 assert.deepEqual(f.calls.market,[]);
});

test('missing grant, wrong PIN, and wrong account never read a protection snapshot',async t=>{
 const f=await createProtectionHttpFixture(t);
 const grant=await f.request({grant:false});
 assert.equal(grant.status,403);
 assert.equal(f.calls.pin,0);
 assert.equal(f.calls.rpc,0);
 const pin=await f.request({body:{...input,pin:'000000'}});
 assert.equal(pin.status,403);
 assert.equal(f.calls.rpc,0);
 const account=await f.request({body:{...input,accountId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'}});
 assert.notEqual(account.status,200);
 assert.equal(f.calls.rpc,0);
 assert.deepEqual(f.calls.market,[]);
});

test('snapshot failure remains a read-only non-execution response',async t=>{
 const f=await createProtectionHttpFixture(t,{snapshotError:true});
 const result=await f.request();
 assert.notEqual(result.body?.executionAllowed,true);
 assert.doesNotMatch(JSON.stringify(result.body),/private[-_ ]?(?:secret|key|credential)/i);
 assert.equal(f.calls.rpc,1);
 assert.deepEqual(f.calls.market,[]);
});
