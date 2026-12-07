import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'

// Isolate the middleware from Supabase and the diagnostic collector.
// Keep the complete production cache implementation and mock only its imports.
const source = await readFile(new URL('../src/services/publicStoryRecommendationsCache.service.js', import.meta.url), 'utf8')
const isolated = source
  .replace("import { getReaderAgeAccess } from './storyAgeAccess.service.js'", 'const getReaderAgeAccess = async req => ({ can_view_adult_stories: Boolean(req.adult) })')
  .replace("import { markRequestDiagnostic } from './trafficDiagnostic.service.js'", 'const markRequestDiagnostic = () => {}')
let instance = 0
async function load() {
  return import(`data:text/javascript;base64,${Buffer.from(`${isolated}\n// instance ${++instance}`).toString('base64')}`)
}
class Response extends EventEmitter {
  statusCode = 200
  headers = {}
  headersSent = false
  writableEnded = false
  destroyed = false
  setHeader(name, value) { this.headers[name] = value }
  status(code) { this.statusCode = code; return this }
  json(body) { this.body = body; this.headersSent = true; this.writableEnded = true; this.emit('finish'); return this }
}
const body = (author = [], similar = []) => ({ ok: true, author_stories: author.map(id => ({id})), similar_stories: similar.map(id => ({id})) })
const req = (storyId, adult = false) => ({ params: {storyId}, query: {}, adult })
async function request(mod, storyId, value, adult = false) {
  const res = new Response()
  let origin = 0
  await mod.cachePublicStoryRecommendations(req(storyId, adult), res, error => { if (error) throw error; origin++; res.json(value) })
  return {res, origin}
}
test('invalidates anchor and both candidate lists, keeps unrelated entries', async () => {
  const m = await load()
  await request(m, 'target', body(['other']))
  await request(m, 'a', body(['target']))
  await request(m, 'b', body([], ['target']))
  await request(m, 'c', body(['unrelated']))
  m.invalidatePublicStoryRecommendationsCache('TARGET')
  for (const id of ['target','a','b']) {
    const next = await request(m, id, body())
    assert.equal(next.origin, 1)
    assert.deepEqual(next.res.body, body())
  }
  assert.equal((await request(m, 'c', body())).origin, 0)
})
test('invalidates all age variants that contain the changed story', async () => {
  const m = await load()
  for (const adult of [false,true]) await request(m, 'anchor', body(['changed']), adult)
  m.invalidatePublicStoryRecommendationsCache('changed')
  for (const adult of [false,true]) assert.equal((await request(m, 'anchor', body(), adult)).origin, 1)
})
test('blank story ID leaves unrelated cache untouched', async () => {
  const m = await load()
  await request(m, 'a', body(['x']))
  m.invalidatePublicStoryRecommendationsCache(' ')
  assert.equal((await request(m, 'a', body())).origin, 0)
})
test('old origin cannot refill cache after invalidation', async () => {
  const m = await load()
  const res = new Response()
  await m.cachePublicStoryRecommendations(req('a'), res, () => {})
  m.invalidatePublicStoryRecommendationsCache('deleted')
  res.json(body(['deleted']))
  const next = await request(m, 'a', body())
  assert.equal(next.origin, 1)
  assert.deepEqual(next.res.body, body())
})
test('in-flight waiter retries and receives fresh recommendations after mutation', async () => {
  const m = await load()
  const first = new Response(), waiter = new Response()
  await m.cachePublicStoryRecommendations(req('a'), first, () => {})
  let calls = 0
  const pending = m.cachePublicStoryRecommendations(req('a'), waiter, error => { if (error) throw error; calls++; waiter.json(body()) })
  await Promise.resolve()
  m.invalidatePublicStoryRecommendationsCache('deleted')
  first.json(body(['deleted']))
  await pending
  assert.equal(calls, 1)
  assert.deepEqual(waiter.body, body())
  assert.equal((await request(m, 'a', body(['stale']))).origin, 0)
})
test('normal in-flight requests still coalesce without mutation', async () => {
  const m = await load()
  const first = new Response(), waiter = new Response()
  await m.cachePublicStoryRecommendations(req('a'), first, () => {})
  const pending = m.cachePublicStoryRecommendations(req('a'), waiter, () => assert.fail('unnecessary origin request'))
  await Promise.resolve()
  first.json(body(['current']))
  await pending
  assert.deepEqual(waiter.body, body(['current']))
})
