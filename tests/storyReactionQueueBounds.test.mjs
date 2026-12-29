import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

async function fixture() {
  const source = await readFile(new URL('../src/services/storyReactionMicroBatcher.service.js', import.meta.url), 'utf8')
  const calls = []
  const releases = []
  const key = Symbol.for('shadow.reaction.queue.test')
  globalThis[key] = {
    supabase: { rpc: async (name, { p_items }) => {
      calls.push(p_items)
      await new Promise(resolve => releases.push(resolve))
      return { data: p_items.map(item => ({ ...item, ok: true, action: 'unchanged' })), error: null }
    } },
    incrementAuthorPageAnalytics: async () => {}
  }
  const code = source.replace("import { supabase } from '../config/supabase.js'", "const { supabase } = globalThis[Symbol.for('shadow.reaction.queue.test')]")
    .replace("import { incrementAuthorPageAnalytics } from './authorAnalytics.service.js'", "const { incrementAuthorPageAnalytics } = globalThis[Symbol.for('shadow.reaction.queue.test')]")
  const api = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
  return { api, calls, releases, key }
}

test('reaction queue rejects overflow and drains accepted events in bounded batches', { timeout: 10000 }, async () => {
  const f = await fixture()
  const jobs = []
  const enqueue = (start, count) => f.api.enqueueStoryReactionBatch({ userId: 'reader', events: Array.from({ length: count }, (_, i) => ({ story_id: `story-${start+i}`, liked: true })) })
  const waitFor = async predicate => {
    const deadline = Date.now() + 3000
    while (!predicate()) {
      assert.ok(Date.now() < deadline, 'timed out waiting for batch')
      await new Promise(resolve => setTimeout(resolve, 5))
    }
  }
  try {
    for (let i=0;i<10;i++) jobs.push(enqueue(i*200,200))
    await assert.rejects(enqueue(2000,1), { code: 'REACTION_QUEUE_BUSY' })
    for (let i=0;i<5;i++) {
      await waitFor(() => f.releases.length > 0)
      f.releases.shift()()
    }
    const results = await Promise.all(jobs)
    assert.equal(results.flatMap(r => r.results).length, 2000)
    assert.equal(f.calls.length, 5)
    assert.ok(f.calls.every(items => items.length <= 500))
  } finally {
    delete globalThis[f.key]
  }
})

test('both reaction endpoints expose retryable overload response', async () => {
  const source = await readFile(new URL('../src/controllers/reactions.controller.js', import.meta.url), 'utf8')
  assert.equal((source.match(/error\?\.code === 'REACTION_QUEUE_BUSY'/g) || []).length, 2)
  assert.equal((source.match(/res\.setHeader\('Retry-After', '2'\)/g) || []).length, 2)
  assert.equal((source.match(/res\.status\(503\)/g) || []).length, 2)
})
