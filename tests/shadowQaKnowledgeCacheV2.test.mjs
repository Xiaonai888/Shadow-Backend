import test from 'node:test'
import assert from 'node:assert/strict'
import { createShadowQaCache } from '../src/services/shadowAi/knowledge/shadowQaCache.service.js'
const snapshot=version=>({version,entries:[]})
test('default cache lasts 15 minutes and coalesces concurrent reads',async()=>{
 let time=0,reads=0
 const cache=createShadowQaCache({now:()=>time,readSnapshot:async()=>snapshot(++reads)})
 const results=await Promise.all(Array.from({length:30},()=>cache.getIndex()))
 assert.equal(reads,1);assert.ok(results.every(x=>x===results[0]))
 time=899999;assert.equal((await cache.getIndex()).version,1)
 time=900000;assert.equal((await cache.getIndex()).version,2);assert.equal(reads,2)
})
test('publish invalidation refreshes immediately',async()=>{
 let reads=0;const cache=createShadowQaCache({readSnapshot:async()=>snapshot(++reads)})
 await cache.getIndex();cache.invalidate();assert.equal((await cache.getIndex()).version,2)
})
test('invalidated in-flight snapshot cannot replace new version',async()=>{
 let resolve,reads=0
 const cache=createShadowQaCache({readSnapshot:()=>++reads===1?new Promise(r=>{resolve=r}):snapshot(2)})
 const old=cache.getIndex();const rejected=assert.rejects(old,{code:'SHADOW_AI_QA_UNAVAILABLE'});await Promise.resolve()
 cache.invalidate();assert.equal((await cache.getIndex()).version,2);resolve(snapshot(1));await rejected
 assert.equal((await cache.getIndex()).version,2)
})
test('failure backs off without serving expired knowledge',async()=>{
 let time=0,reads=0
 const cache=createShadowQaCache({now:()=>time,readSnapshot:async()=>{if(++reads===2)throw Error('offline');return snapshot(reads)}})
 await cache.getIndex();time=900000;await assert.rejects(cache.getIndex());await assert.rejects(cache.getIndex());assert.equal(reads,2)
 time+=15000;assert.equal((await cache.getIndex()).version,3)
})
test('custom short TTL remains supported',async()=>{
 let time=0,reads=0;const cache=createShadowQaCache({ttlMs:1000,now:()=>time,readSnapshot:()=>snapshot(++reads)})
 await cache.getIndex();time=1000;assert.equal((await cache.getIndex()).version,2)
 assert.throws(()=>createShadowQaCache({readSnapshot:()=>snapshot(1),ttlMs:900001}),TypeError)
})
