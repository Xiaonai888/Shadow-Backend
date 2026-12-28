import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHmac } from 'node:crypto'
import vm from 'node:vm'

const original = readFileSync(new URL('../src/services/boostAnalyticsTracking.service.js', import.meta.url), 'utf8')
const source = original
  .replace(/^import \{ createHmac \} from 'node:crypto'\r?\n/m, '')
  .replace(/^import \{ supabase \} from '\.\.\/config\/supabase\.js'\r?\n/m, '')
  .replaceAll('export async function ', 'async function ')
  .replaceAll('export function ', 'function ')

function harness() {
  let now = Date.parse('2026-12-28T00:00:00.000Z')
  let calls = 0
  let failNext = false
  let latestRow = null
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])) }
    static now() { return now }
  }
  const supabase = {
    from(name) {
      assert.equal(name, 'shadow_reader_interest_events')
      return { async upsert(row, options) {
        calls += 1
        latestRow = row
        assert.equal(options.onConflict, 'event_key')
        assert.equal(options.ignoreDuplicates, true)
        if (failNext) { failNext = false; return { error: { code: 'DOWN' } } }
        return { error: null }
      } }
    },
  }
  const api = vm.runInNewContext(`${source}\n({recordReaderBoostInterest})`, {
    createHmac, supabase, Date: Clock, Set, Map, Number, String,
    process: { env: { JWT_SECRET: 'unit-test-secret' } },
  })
  const input = { readerId: 'reader', eventType: 'read', sourceId: 'story:1', actionId: 'ep:1:2026-12-28' }
  return { ...api, input, calls: () => calls, row: () => latestRow,
    advance: (ms) => { now += ms }, fail: () => { failNext = true } }
}

test('reader interest cache avoids hourly duplicate upserts, preserves daily key', async () => {
  const h = harness()
  assert.equal((await h.recordReaderBoostInterest(h.input)).recorded, true)
  assert.equal(h.calls(), 1)
  const firstKey = h.row().event_key
  h.advance(2 * 60 * 60 * 1000)
  assert.equal((await h.recordReaderBoostInterest(h.input)).recorded, true)
  assert.equal(h.calls(), 1, '2-hour duplicate must remain in worker cache')
  h.advance(23 * 60 * 60 * 1000)
  assert.equal((await h.recordReaderBoostInterest(h.input)).recorded, true)
  assert.equal(h.calls(), 2, 'event can retry database after 24h')
  assert.equal(h.row().event_key, firstKey)
  assert.equal(h.row().event_day, '2026-12-29')
})

test('failed writes are not cached and invalid events never call database', async () => {
  const h = harness()
  h.fail()
  await assert.rejects(h.recordReaderBoostInterest(h.input))
  assert.equal(h.calls(), 1)
  assert.equal((await h.recordReaderBoostInterest(h.input)).recorded, true)
  assert.equal(h.calls(), 2)
  assert.equal((await h.recordReaderBoostInterest({ ...h.input, eventType: 'invalid' })).recorded, false)
  assert.equal(h.calls(), 2)
})
