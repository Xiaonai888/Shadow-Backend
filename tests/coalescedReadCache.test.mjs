import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCoalescedReadCache } from '../src/services/coalescedReadCache.service.js'

const make = (options = {}) => createCoalescedReadCache({ ttlMs: 100, maxEntries: 8, maxPending: 8, batchSize: 2, ...options })
const rows = keys => new Map(keys.map(key => [key, `value:${key}`]))
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r }); return { resolve, promise } }

test('five simultaneous reads perform one load and preserve result', async () => {
  const cache = make(); let calls = 0
  const load = async keys => { calls++; return rows(keys) }
  const result = await Promise.all(Array.from({ length: 5 }, () => cache.readMany(['a'], load, 0)))
  assert.equal(calls, 1)
  for (const value of result) assert.deepEqual(value, rows(['a']))
})
test('overlapping requests only load missing keys, retaining batch limit', async () => {
  const cache = make(); const calls = []
  const load = async keys => { calls.push([...keys]); return rows(keys) }
  const [a,b] = await Promise.all([cache.readMany(['a','b','c'], load, 0), cache.readMany(['b','c','d'], load, 0)])
  assert.deepEqual(a, rows(['a','b','c'])); assert.deepEqual(b, rows(['b','c','d']))
  assert.deepEqual(calls.flat().sort(), ['a','b','c','d']); assert.ok(calls.every(x => x.length <= 2))
})
test('batches start sequentially within one request', async () => {
  const cache = make(); const gate = deferred(); const calls = []
  const request = cache.readMany(['a','b','c'], async keys => { calls.push(keys); if (keys[0] === 'a') await gate.promise; return rows(keys) }, 0)
  await Promise.resolve(); await Promise.resolve(); assert.equal(calls.length, 1)
  gate.resolve(); await request; assert.equal(calls.length, 2)
})
test('invalidation detaches pending reads and preserves newer cached result', async () => {
  const cache = make(); const gate = deferred()
  const first = cache.readMany(['a'], () => gate.promise, 0)
  cache.invalidate('a')
  await cache.readMany(['a'], async () => new Map([['a','new']]), 1)
  gate.resolve(new Map([['a','old']])); await first
  assert.equal((await cache.readMany(['a'], () => assert.fail('unexpected load'), 2)).get('a'), 'new')
})
test('clear detaches all pending reads', async () => {
  const cache = make(); const gate = deferred()
  const first = cache.readMany(['a','b'], () => gate.promise, 0)
  cache.clear(); gate.resolve(rows(['a','b'])); await first
  let called = 0
  await cache.readMany(['a','b'], async keys => { called++; return rows(keys) }, 1)
  assert.equal(called, 1)
})
test('expired data is refreshed and cache capacity stays bounded', async () => {
  const cache = make({ maxEntries: 1 }); let calls = 0
  const load = async keys => { calls++; return rows(keys) }
  await cache.readMany(['a'], load, 0); await cache.readMany(['a'], load, 99); assert.equal(calls, 1)
  await cache.readMany(['a'], load, 100); assert.equal(calls, 2)
  await cache.readMany(['b'], load, 101); await cache.readMany(['a'], load, 102); assert.equal(calls, 4)
})
test('pending overflow still returns complete results and cannot populate cache', async () => {
  const cache = make({ maxPending: 1 }); const gate = deferred()
  const first = cache.readMany(['a','b'], () => gate.promise, 0)
  gate.resolve(rows(['a','b'])); assert.deepEqual(await first, rows(['a','b']))
  let calls = 0; await cache.readMany(['b'], async keys => { calls++; return rows(keys) }, 1); assert.equal(calls, 1)
})
test('failure clears pending state and stops remaining batches', async () => {
  const cache = make(); let calls = 0
  await assert.rejects(cache.readMany(['a','b','c'], async () => { calls++; throw Error('database failed') }, 0), /database failed/)
  assert.equal(calls, 1)
  assert.deepEqual(await cache.readMany(['a','b','c'], rows, 1), rows(['a','b','c']))
})
test('missing rows are not silently cached as successful', async () => {
  const cache = make()
  await assert.rejects(cache.readMany(['a'], async () => new Map(), 0), /Incomplete/)
  assert.deepEqual(await cache.readMany(['a'], rows, 1), rows(['a']))
})
test('hot keys use LRU eviction, avoiding unnecessary database calls', async () => {
  const cache = make({ maxEntries: 2 }); let calls = 0
  const load = async keys => { calls++; return rows(keys) }
  await cache.readMany(['a'], load, 0) // DB
  await cache.readMany(['b'], load, 1) // DB
  await cache.readMany(['a'], load, 2) // cache hit: promote a
  await cache.readMany(['c'], load, 3) // DB: evicts b, not hot a
  await cache.readMany(['a'], load, 4) // hit
  await cache.readMany(['b'], load, 5) // DB
  assert.equal(calls, 4) // FIFO prior behavior would execute five DB loads.
})
test('hot-key promotion never extends the configured TTL', async () => {
  const cache = make({ maxEntries: 2 }); let calls = 0
  const load = async keys => { calls++; return rows(keys) }
  await cache.readMany(['a'], load, 0)
  await cache.readMany(['a'], load, 99)
  await cache.readMany(['a'], load, 100)
  assert.equal(calls, 2)
})
