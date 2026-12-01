import test from 'node:test'
import assert from 'node:assert/strict'
import { getYoutubeReelDuration } from '../src/services/youtubeReelMetadata.service.js'

const originalFetch = globalThis.fetch
const originalKey = process.env.YOUTUBE_DATA_API_KEY
process.env.YOUTUBE_DATA_API_KEY = 'test-key'
test.after(() => {
  globalThis.fetch = originalFetch
  if (originalKey === undefined) delete process.env.YOUTUBE_DATA_API_KEY
  else process.env.YOUTUBE_DATA_API_KEY = originalKey
})
const ok = (duration = 'PT2M5S') => ({ ok: true, json: async () => ({ items: [{ contentDetails: { duration } }] }) })

test('same video shares request and duration cache', async () => {
  let calls = 0
  globalThis.fetch = async () => { calls++; return ok() }
  const values = await Promise.all(Array.from({length: 10}, () => getYoutubeReelDuration('aaaaaaaaaaa')))
  assert.deepEqual(values, Array(10).fill(125))
  assert.equal(await getYoutubeReelDuration('aaaaaaaaaaa'), 125)
  assert.equal(calls, 1)
})

test('failure is not cached and can retry', async () => {
  let calls = 0
  globalThis.fetch = async () => ++calls === 1 ? { ok: false } : ok('PT3M')
  assert.equal(await getYoutubeReelDuration('bbbbbbbbbbb'), null)
  assert.equal(await getYoutubeReelDuration('bbbbbbbbbbb'), 180)
  assert.equal(calls, 2)
})

test('invalid ID does not call YouTube', async () => {
  globalThis.fetch = async () => { throw new Error('unexpected fetch') }
  assert.equal(await getYoutubeReelDuration('bad'), null)
})

test('pending limit does not start an extra metadata fetch', async () => {
  let calls = 0, release
  const gate = new Promise(r => { release = r })
  globalThis.fetch = async () => { calls++; await gate; return ok() }
  const pending = Array.from({length: 32}, (_, i) => getYoutubeReelDuration(`t${String(i).padStart(10,'0')}`))
  try {
    assert.equal(await getYoutubeReelDuration('overflow000'), null)
    assert.equal(calls, 32)
  } finally { release(); await Promise.all(pending) }
  assert.equal(await getYoutubeReelDuration('overflow000'), 125)
})
