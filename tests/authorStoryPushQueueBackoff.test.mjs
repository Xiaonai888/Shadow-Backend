import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'

// Keep the real queue scheduling code under test, with a virtual clock and an
// injected Supabase client. No real credentials, network, or server startup.
function createHarness({ claim, deliver = async () => true, finish = async rows => rows.length } = {}) {
  const file = new URL('../src/services/authorStoryPushQueue.service.js', import.meta.url)
  let source = readFileSync(file, 'utf8')
  source = source
    .replace("import { supabase } from '../config/supabase.js'", 'const { supabase } = deps')
    .replace("import { sendAuthorStoryPushSafely } from './authorStoryPush.service.js'", 'const { sendAuthorStoryPushSafely } = deps')
    .replace(/export function /g, 'function ')
  if (!source.includes('const { supabase } = deps') || !source.includes('function startAuthorStoryPushQueue')) {
    throw new Error('Author push queue source contract changed')
  }
  const log = { claims: 0, finishes: [], cleanups: 0 }
  const clock = { now: 1_800_000_000_000, tasks: [], seq: 0 }
  class FakeDate extends Date { static now() { return clock.now } }
  function setTimeoutFake(fn, delay) {
    const item = { id: ++clock.seq, at: clock.now + Math.max(0, Number(delay)), fn, active: true, unref() {} }
    clock.tasks.push(item)
    return item
  }
  function clearTimeoutFake(item) { if (item) item.active = false }
  const supabase = {
    async rpc(name, args) {
      if (name === 'claim_author_story_push_jobs') { log.claims++; return claim(log.claims, args) }
      if (name === 'finish_author_story_push_jobs') { log.finishes.push(args.p_results); return { data: await finish(args.p_results), error: null } }
      throw new Error('Unexpected RPC: ' + name)
    },
    from(table) {
      assert.equal(table, 'author_story_push_jobs')
      return { delete() { return this }, in() { return this }, async lt() { log.cleanups++; return { error: null } } }
    },
  }
  const factory = new Function('deps', 'setTimeout', 'clearTimeout', 'Date', 'console',
    `${source}\nreturn {startAuthorStoryPushQueue,wakeAuthorStoryPushQueue}`)
  const queue = factory({ supabase, sendAuthorStoryPushSafely: deliver }, setTimeoutFake, clearTimeoutFake, FakeDate,
    { info() {}, warn() {}, error() {} })
  async function flush() { for (let i = 0; i < 24; i++) await Promise.resolve() }
  async function advance(ms) {
    const until = clock.now + ms
    let safety = 0
    while (true) {
      await flush()
      const pending = clock.tasks.filter(item => item.active && item.at <= until).sort((a,b)=>a.at-b.at || a.id-b.id)
      if (!pending.length) break
      if (++safety > 100) throw new Error('Timer spin')
      const next = pending[0]; next.active = false; clock.now = next.at; next.fn()
      await flush()
    }
    clock.now = until
    await flush()
  }
  return { queue, log, advance, clock }
}

const env = { ...process.env }
process.env.AUTHOR_STORY_PUSH_QUEUE_ENABLED = 'true'
process.env.ONESIGNAL_APP_ID = 'test-app'
process.env.ONESIGNAL_REST_API_KEY = 'test-key'

test('failed claim retries at 60s then 120s instead of healthy 10-minute idle', async () => {
  const h = createHarness({ claim: async () => { throw Error('temporary Supabase outage') } })
  h.queue.startAuthorStoryPushQueue()
  await h.advance(1000)
  assert.equal(h.log.claims, 1)
  await h.advance(59_999)
  assert.equal(h.log.claims, 1)
  await h.advance(1)
  assert.equal(h.log.claims, 2)
  await h.advance(119_999)
  assert.equal(h.log.claims, 2)
  await h.advance(1)
  assert.equal(h.log.claims, 3)
})

test('wake while provider backoff active never bypasses retryNotBefore', async () => {
  const h = createHarness({ claim: async () => { throw Error('offline') } })
  h.queue.startAuthorStoryPushQueue()
  await h.advance(1000)
  h.queue.wakeAuthorStoryPushQueue()
  await h.advance(20_000)
  h.queue.wakeAuthorStoryPushQueue()
  await h.advance(39_999)
  assert.equal(h.log.claims, 1)
  await h.advance(1)
  assert.equal(h.log.claims, 2)
})

test('empty healthy queue retains ten-minute idle polling', async () => {
  const h = createHarness({ claim: async () => ({ data: [], error: null }) })
  h.queue.startAuthorStoryPushQueue()
  await h.advance(1000)
  assert.equal(h.log.claims, 1)
  await h.advance(599_999)
  assert.equal(h.log.claims, 1)
  await h.advance(1)
  assert.equal(h.log.claims, 2)
})

process.on('exit', () => {
  for (const key of ['AUTHOR_STORY_PUSH_QUEUE_ENABLED', 'ONESIGNAL_APP_ID', 'ONESIGNAL_REST_API_KEY']) {
    if (env[key] === undefined) delete process.env[key]
    else process.env[key] = env[key]
  }
})
