import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {resolveSellerRuntimeFlags,createSellerRuntimeOptions} from '../services/sellerRuntimeConfig.service.js'
const all={SHADOW_SELLER_API_READY:'true',SHADOW_SELLER_CATALOG_READY:'true',SHADOW_SELLER_STORY_READY:'true',SHADOW_SELLER_PUBLIC_READY:'true',SHADOW_SELLER_TRACKING_READY:'true',SHADOW_SELLER_ADMIN_READ_READY:'true',SHADOW_SELLER_QUALIFIED_READ_READY:'true'}
test('all defaults off',()=>assert.ok(Object.values(resolveSellerRuntimeFlags({})).every(x=>x===false)))
test('master off overrides every child',()=>assert.ok(Object.values(resolveSellerRuntimeFlags({...all,SHADOW_SELLER_API_READY:'false'})).every(x=>x===false)))
test('only literal true enables',()=>assert.equal(resolveSellerRuntimeFlags({...all,SHADOW_SELLER_API_READY:'TRUE'}).ready,false))
test('catalog dependency blocks story and tracking',()=>{const f=resolveSellerRuntimeFlags({...all,SHADOW_SELLER_CATALOG_READY:'false'});assert.equal(f.storyReady,false);assert.equal(f.trackingReady,false);assert.equal(f.publicReady,true)})
test('public dependency blocks tracking',()=>assert.equal(resolveSellerRuntimeFlags({...all,SHADOW_SELLER_PUBLIC_READY:'false'}).trackingReady,false))
test('qualified reading independently gated',()=>assert.equal(resolveSellerRuntimeFlags({...all,SHADOW_SELLER_QUALIFIED_READ_READY:'false'}).qualifiedReadReady,false))
test('disabled tracking needs no secret',()=>{const r=createSellerRuntimeOptions({env:{...all,SHADOW_SELLER_TRACKING_READY:'false'},onError:()=>assert.fail('unexpected diagnostic')});assert.equal(r.trackingReady,false);assert.equal(r.codec,undefined)})
test('missing secret isolates failure without disabling catalog',()=>{const logs=[];const r=createSellerRuntimeOptions({env:all,onError:x=>logs.push(x)});assert.equal(r.trackingReady,false);assert.equal(r.qualifiedReadReady,false);assert.equal(r.catalogReady,true);assert.deepEqual(logs,['SELLER_GUEST_SECRET_INVALID'])})
test('invalid or degenerate key fails closed',()=>{for(const s of ['weak',Buffer.alloc(32).toString('base64url'),randomBytes(32).toString('base64')])assert.equal(createSellerRuntimeOptions({env:{...all,SHADOW_SELLER_GUEST_SECRET:s}}).trackingReady,false)})
test('valid dedicated key enables cookie continuity across instances',()=>{const env={...all,SHADOW_SELLER_GUEST_SECRET:randomBytes(32).toString('base64url')};const a=createSellerRuntimeOptions({env}),b=createSellerRuntimeOptions({env});const issued=a.codec.issue();assert.equal(a.trackingReady,true);assert.equal(a.qualifiedReadReady,true);assert.equal(b.codec.verify(issued.token).digest,issued.digest);assert.ok(!JSON.stringify(a).includes(env.SHADOW_SELLER_GUEST_SECRET))})
test('diagnostic callback failure cannot interrupt existing startup',()=>assert.equal(createSellerRuntimeOptions({env:all,onError:()=>{throw Error('logger')}}).trackingReady,false))
