import test from 'node:test'
import assert from 'node:assert/strict'
import { createFastFeedSingleFlight } from '../src/services/fastFeedSingleFlight.service.js'

function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

test('identical simultaneous public feed reads share one loader', async () => {
  const read = createFastFeedSingleFlight()
  const gate = deferred()
  let calls = 0
  const load = () => { calls++; return gate.promise }
  const requests = Array.from({ length: 10 }, () => read('[8,0,""]', load))
  gate.resolve({ ok: true, videos: [] })
  assert.deepEqual(await Promise.all(requests), Array(10).fill({ ok: true, videos: [] }))
  assert.equal(calls, 1)
})
test('different page, limit and creator keys stay isolated', async () => {
  const read = createFastFeedSingleFlight()
  const keys = ['[8,0,""]','[8,8,""]','[20,0,""]','[8,0,"creator"]']
  assert.deepEqual(await Promise.all(keys.map(key => read(key, () => key))), keys)
})
test('completed responses are never reused', async () => {
  const read = createFastFeedSingleFlight()
  let calls = 0
  assert.equal(await read('a', () => ++calls), 1)
  assert.equal(await read('a', () => ++calls), 2)
})
test('shared failure is cleaned up and next read can succeed', async () => {
  const read = createFastFeedSingleFlight()
  const gate = deferred()
  const a = read('a', () => gate.promise)
  const b = read('a', () => assert.fail('duplicate load'))
  gate.reject(new Error('db unavailable'))
  const results = await Promise.allSettled([a,b])
  assert.ok(results.every(r => r.status === 'rejected' && r.reason.message === 'db unavailable'))
  assert.equal(await read('a', () => 'recovered'), 'recovered')
})
test('synchronous loader errors also release the key', async () => {
  const read = createFastFeedSingleFlight()
  await assert.rejects(read('a', () => { throw Error('sync') }), /sync/)
  assert.equal(await read('a', () => true), true)
})
test('old active response is not joined outside the short window', async () => {
  let now = 0
  const read = createFastFeedSingleFlight({ clock: () => now })
  const gate = deferred()
  const a = read('a', () => gate.promise)
  now = 501
  assert.equal(await read('a', () => 'fresh'), 'fresh')
  gate.resolve('old')
  assert.equal(await a, 'old')
})
test('follower cap bypasses without replacing original flight', async () => {
  const read = createFastFeedSingleFlight({ maxFollowers: 1 })
  const gate = deferred()
  const a = read('a', () => gate.promise)
  const b = read('a', () => assert.fail('follower ran'))
  assert.equal(await read('a', () => 'bypass'), 'bypass')
  gate.resolve('shared')
  assert.deepEqual(await Promise.all([a,b]), ['shared','shared'])
})
test('key cap bypasses and frees capacity after completion', async () => {
  const read = createFastFeedSingleFlight({ maxKeys: 1 })
  const gate = deferred()
  const a = read('a', () => gate.promise)
  assert.equal(await read('b', () => 'bypass'), 'bypass')
  gate.resolve('done'); await a
  let calls = 0
  const loader = () => ++calls
  assert.deepEqual(await Promise.all([read('b',loader),read('b',loader)]), [1,1])
})
