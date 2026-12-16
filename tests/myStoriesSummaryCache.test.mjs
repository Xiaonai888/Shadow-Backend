import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getCachedMyStories as get, invalidateMyStoriesCache as invalidate } from '../src/services/myStoriesCache.service.js'
const summary = { view: 'summary' }
const fullRows = [{ id: 's1', title: 'Story', description: 'Full detail' }]
const shortRows = [{ id: 's1', title: 'Story' }]
const never = () => assert.fail('unexpected loader')

test('legacy full and summary never share cache', async () => {
  assert.deepEqual(await get('a', () => shortRows, summary), shortRows)
  assert.deepEqual(await get('a', () => fullRows), fullRows)
  assert.deepEqual(await get('a', never, summary), shortRows)
  assert.deepEqual(await get('a', never), fullRows)
})
test('author isolation', async () => {
  assert.deepEqual(await get('b', () => [{ id: 'b' }], summary), [{ id: 'b' }])
  assert.deepEqual(await get('a', never, summary), shortRows)
})
test('simultaneous requests deduplicate for the same representation', async () => {
  let n = 0
  const load = async () => { n++; return shortRows }
  assert.deepEqual(await Promise.all([get('c', load, summary), get('c', load, summary)]), [shortRows, shortRows])
  assert.equal(n, 1)
})
test('simultaneous full and summary requests stay separate', async () => {
  assert.deepEqual(await Promise.all([get('d', () => fullRows), get('d', () => shortRows, summary)]), [fullRows, shortRows])
})
test('existing invalidation clears both representations', async () => {
  await get('e', () => fullRows)
  await get('e', () => shortRows, summary)
  invalidate('e')
  assert.deepEqual(await get('e', () => [{ id: 'new-full' }]), [{ id: 'new-full' }])
  assert.deepEqual(await get('e', () => [{ id: 'new-summary' }], summary), [{ id: 'new-summary' }])
})
test('invalidated in-flight responses cannot repopulate stale cache', async () => {
  for (const view of ['full', 'summary']) {
    const id = `race-${view}`
    let finish
    const old = get(id, () => new Promise(resolve => { finish = resolve }), { view })
    await Promise.resolve()
    invalidate(id)
    await get(id, () => [{ id: 'new' }], { view })
    finish([{ id: 'old' }])
    await old
    assert.deepEqual(await get(id, never, { view }), [{ id: 'new' }])
  }
})
test('loader failures do not poison the cache', async () => {
  await assert.rejects(get('f', () => { throw new Error('failure') }, summary), /failure/)
  assert.deepEqual(await get('f', () => shortRows, summary), shortRows)
})
test('unknown views retain full behavior', async () => {
  await get('g', () => fullRows)
  assert.deepEqual(await get('g', never, { view: 'unknown' }), fullRows)
})
