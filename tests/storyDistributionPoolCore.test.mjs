import test from 'node:test'
import assert from 'node:assert/strict'
import { createDistributionPoolCache, mergeDistinct, DISTRIBUTION_POLICY as P, DISTRIBUTION_LANGUAGES as languages, DISTRIBUTION_TYPES as types } from '../src/services/storyDistributionPoolCore.service.js'
function fixture() {
  let time = 1700000000000, base = 0, metadata = 0, fail = false
  const cache = createDistributionPoolCache({now:()=>time, loadBase:async ({limit})=>{base++; return Array.from({length:limit},(_,i)=>`base-${i}`)},loadMetadata:async ({ids,capacity})=>{metadata++; if(fail) throw Error('test failure'); return [...ids.map(id=>({id})),...Array.from({length:capacity},(_,i)=>({id:`recent-${i}`}))]}})
  return {cache, advance:ms=>{time+=ms}, counts:()=>[base,metadata], fail:()=>{fail=true}}
}
test('deduplication and hard limit',()=>assert.deepEqual(mergeDistinct([[{id:'a'},{id:'b'}],[{id:'a'},{id:'c'}]],2).map(x=>x.id),['a','b']))
test('concurrent reads share one refresh; metadata and weekly expiry',async()=>{const f=fixture(); const rows=await Promise.all(Array.from({length:20},()=>f.cache.read('Khmer','novel'))); assert.equal(rows[0].length,100); assert.deepEqual(f.counts(),[1,1]); f.advance(P.metadataMs); await f.cache.read('Khmer','novel'); assert.deepEqual(f.counts(),[1,2]); f.advance(P.weeklyMs); await f.cache.read('Khmer','novel'); assert.deepEqual(f.counts(),[2,3])})
test('all scopes bounded to 1000 candidates',async()=>{const f=fixture(); for(const language of languages) for(const type of types) await f.cache.read(language,type); assert.equal(f.cache.inspect().scopes,15); assert.equal(f.cache.inspect().candidates,1000); await assert.rejects(f.cache.read('invalid','novel')); assert.equal(f.cache.inspect().scopes,15)})
test('failure cooldown blocks repeated database work',async()=>{const f=fixture(); f.fail(); await assert.rejects(f.cache.read('Khmer','novel')); await assert.rejects(f.cache.read('Khmer','novel')); assert.deepEqual(f.counts(),[1,1]); f.advance(P.failureCooldownMs); await assert.rejects(f.cache.read('Khmer','novel')); assert.deepEqual(f.counts(),[1,2])})
test('invalidation forces metadata refresh',async()=>{const f=fixture(); await f.cache.read('Khmer','novel'); f.cache.invalidate(); await f.cache.read('Khmer','novel'); assert.deepEqual(f.counts(),[1,2])})
