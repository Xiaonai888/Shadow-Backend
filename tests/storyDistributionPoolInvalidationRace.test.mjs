import test from 'node:test'
import assert from 'node:assert/strict'
import { createDistributionPoolCache } from '../src/services/storyDistributionPoolCore.service.js'

function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

async function until(predicate) {
  for (let i = 0; i < 30; i++) {
    if (predicate()) return
    await Promise.resolve()
  }
  assert.fail('async refresh did not reach expected stage')
}

test('an invalidated in-flight read joins the new refresh without serving obsolete rows', async () => {
  let metadataCalls = 0
  const old = deferred()
  const cache = createDistributionPoolCache({
    loadBase: async () => ['candidate-1'],
    loadMetadata: () => ++metadataCalls === 1 ? old.promise : Promise.resolve([{ id: 'new' }]),
  })
  const first = cache.read('Khmer', 'novel')
  await until(() => metadataCalls === 1)
  cache.invalidate()
  const second = cache.read('Khmer', 'novel')
  assert.deepEqual(await second, [{ id: 'new' }])
  old.resolve([{ id: 'stale' }])
  assert.deepEqual(await first, [{ id: 'new' }])
  assert.deepEqual(await cache.read('Khmer', 'novel'), [{ id: 'new' }])
  assert.equal(metadataCalls, 2)
})

test('concurrent readers after invalidation share exactly one new metadata load', async () => {
  let loads = 0
  const old = deferred(), next = deferred()
  const cache = createDistributionPoolCache({
    loadBase: async () => ['candidate-1'],
    loadMetadata: () => (++loads === 1 ? old.promise : next.promise),
  })
  const before = cache.read('Khmer', 'novel')
  await until(() => loads === 1)
  cache.invalidate()
  const after = Array.from({ length: 30 }, () => cache.read('Khmer', 'novel'))
  await until(() => loads === 2)
  next.resolve([{ id: 'valid' }])
  old.resolve([{ id: 'old' }])
  const results = await Promise.all([before, ...after])
  assert.equal(loads, 2)
  for (const result of results) assert.deepEqual(result, [{ id: 'valid' }])
})
