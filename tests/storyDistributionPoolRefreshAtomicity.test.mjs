import test from 'node:test'
import assert from 'node:assert/strict'
import { createDistributionPoolCache, DISTRIBUTION_POLICY } from '../src/services/storyDistributionPoolCore.service.js'

const deferred = () => {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

async function tickUntil(predicate) {
  for (let i = 0; i < 30; i++) { if (predicate()) return; await Promise.resolve() }
  assert.fail('expected asynchronous stage not reached')
}

test('failed metadata never commits a fresh seven-day base; retry rebuilds it', async () => {
  let clock = 1000, base = 0, metadata = 0
  const cache = createDistributionPoolCache({
    now: () => clock,
    loadBase: async () => [`base-${++base}`],
    loadMetadata: async ({ ids }) => {
      metadata++
      if (metadata === 1) throw Error('temporary database error')
      return ids.map(id => ({ id }))
    },
  })
  await assert.rejects(cache.read('Khmer', 'novel'), /temporary database error/)
  await assert.rejects(cache.read('Khmer', 'novel'), /temporarily unavailable/)
  assert.equal(base, 1)
  clock += DISTRIBUTION_POLICY.failureCooldownMs
  assert.deepEqual(await cache.read('Khmer', 'novel'), [{ id: 'base-2' }])
  assert.equal(base, 2)
})

test('old failed generation cannot impose a cooldown on a successful refresh', async () => {
  let calls = 0
  const old = deferred()
  const cache = createDistributionPoolCache({
    loadBase: async () => ['candidate'],
    loadMetadata: async () => ++calls === 1 ? old.promise : [{ id: 'valid' }],
  })
  const previous = cache.read('English', 'manga')
  await tickUntil(() => calls === 1)
  cache.invalidate()
  assert.deepEqual(await cache.read('English', 'manga'), [{ id: 'valid' }])
  old.reject(Error('old database connection failed'))
  assert.deepEqual(await previous, [{ id: 'valid' }])
  assert.deepEqual(await cache.read('English', 'manga'), [{ id: 'valid' }])
  assert.equal(calls, 2)
})
