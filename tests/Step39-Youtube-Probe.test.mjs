import test from 'node:test'
import assert from 'node:assert/strict'
import { filterLiveYoutubeReels, isLiveYoutubeReel } from '../src/services/youtubeReelVisibility.service.js'
import { probeStudioYoutubeIds } from '../src/services/shadowStudioYoutubeProbe.service.js'

const id = n => String(n).padStart(11, '0')
const row = n => ({ video_url: `https://youtu.be/${id(n)}` })
const requestId = url => new URL(new URL(url).searchParams.get('url')).searchParams.get('v')
const tick = () => new Promise(resolve => setImmediate(resolve))

function withoutKey(t) {
  const saved = Object.fromEntries(['YOUTUBE_DATA_API_KEY','YOUTUBE_API_KEY'].map(key => [key, process.env[key]]))
  for (const key of Object.keys(saved)) delete process.env[key]
  t.after(() => { for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  } })
}

test('feed batches are globally bounded; overload remains unknown and is retried later', async t => {
  withoutKey(t)
  let active = 0, peak = 0, calls = 0, canceled = 0
  const waiters = []
  t.mock.method(globalThis, 'fetch', async () => {
    calls++; active++; peak = Math.max(peak, active)
    await new Promise(resolve => waiters.push(resolve))
    return { ok: true, status: 200, body: { async cancel() { active--; canceled++ } } }
  })
  const first = Array.from({length: 12}, (_, i) => row(100+i))
  const second = Array.from({length: 12}, (_, i) => row(200+i))
  const a = filterLiveYoutubeReels(first)
  const b = filterLiveYoutubeReels(second)
  const c = await filterLiveYoutubeReels([row(300)])
  assert.equal(c.length, 1)
  assert.equal(calls, 12)
  const same = filterLiveYoutubeReels(first)
  assert.equal(calls, 12)
  waiters.splice(0).forEach(resolve => resolve()); await tick()
  assert.equal(calls, 24)
  waiters.splice(0).forEach(resolve => resolve()); await Promise.all([a,b,same])
  assert.equal(peak, 12); assert.equal(canceled, 24)
  const retry = filterLiveYoutubeReels([row(300)])
  assert.equal(calls, 25)
  waiters.splice(0).forEach(resolve => resolve()); await retry
  assert.equal(canceled, 25)
  await filterLiveYoutubeReels(first)
  assert.equal(calls, 25)
})

test('feed preserves gone, live and unknown handling, and releases body', async t => {
  withoutKey(t)
  let canceled = 0
  t.mock.method(globalThis, 'fetch', async url => {
    const code = requestId(url) === id(400) ? 404 : requestId(url) === id(401) ? 503 : 200
    return {ok: code === 200, status: code, body: {async cancel(){canceled++}}}
  })
  const rows = [row(400),row(401),row(402)]
  assert.deepEqual(await filterLiveYoutubeReels(rows), rows.slice(1))
  assert.equal(await isLiveYoutubeReel(rows[0].video_url), false)
  assert.equal(await isLiveYoutubeReel('https://example.com/invalid'), false)
  assert.equal(canceled, 3)
})

test('Google API error releases body and falls back to oEmbed for feed', async t => {
  withoutKey(t); process.env.YOUTUBE_DATA_API_KEY='mock-key'
  let canceled = 0, calls = 0
  t.mock.method(globalThis, 'fetch', async url => {
    calls++
    const google = new URL(url).origin === 'https://www.googleapis.com'
    return {ok: !google, status: google ? 429 : 200, body: {async cancel(){canceled++}}}
  })
  assert.equal(await isLiveYoutubeReel(row(500).video_url),true)
  assert.equal(calls,2); assert.equal(canceled,2)
})

test('Studio oEmbed retains status policy and releases response bodies', async t => {
  withoutKey(t)
  let canceled = 0
  t.mock.method(globalThis, 'fetch', async url => {
    const code = requestId(url) === id(600) ? 410 : requestId(url) === id(601) ? 503 : 200
    return {ok: code === 200, status: code, body: {async cancel(){canceled++}}}
  })
  const data = await probeStudioYoutubeIds([id(600),id(601),id(602)])
  assert.deepEqual([...data.values()],['missing','unknown','live'])
  assert.equal(canceled,3)
})

test('Studio Google failure remains unknown without fallback', async t => {
  withoutKey(t); process.env.YOUTUBE_DATA_API_KEY='mock-key'
  let canceled = 0, calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    return {ok:false,status:429,body:{async cancel(){canceled++}}}
  })
  const result = await probeStudioYoutubeIds([id(700)])
  assert.equal(result.get(id(700)),'unknown')
  assert.equal(canceled,1); assert.equal(calls,1)
})
