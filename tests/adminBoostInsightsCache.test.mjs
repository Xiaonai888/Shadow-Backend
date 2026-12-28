import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const original = readFileSync(new URL('../src/controllers/adminBoostInsights.controller.js', import.meta.url), 'utf8')
const source = original
  .replace(/^import \{ supabase \} from '\.\.\/config\/supabase\.js'\r?\n/m, '')
  .replace('export async function getAdminBoostInsights(', 'async function getAdminBoostInsights(')

function harness() {
  let rpcCalls = 0
  const supabase = { async rpc(name, args) {
    assert.equal(name, 'get_shadow_boost_author_insights')
    rpcCalls += 1
    return { data: { page: args.p_page, call: rpcCalls }, error: null }
  } }
  const getter = vm.runInNewContext(`${source}\ngetAdminBoostInsights`, { supabase, Date, Map, String, Number, JSON, console })
  async function report(page) {
    let response, status = 200
    const res = {
      set() { return this }, status(code) { status = code; return this },
      json(data) { response = data; return this },
    }
    await getter({ query: {
      audience: 'author', kind: 'post', start: '2026-12-01',
      end: '2026-12-20', page, limit: 20, sort: 'newest', search: '',
    } }, res)
    assert.equal(status, 200)
    assert.equal(response?.ok, true)
    return response.data
  }
  return { report, calls: () => rpcCalls }
}

test('Admin Insights evicts one LRU report, not the whole 200-entry cache', async () => {
  const h = harness()
  await h.report(1)
  for (let page = 2; page <= 200; page += 1) await h.report(page)
  assert.equal(h.calls(), 200)
  assert.equal((await h.report(1)).call, 1, 'frequent report remains cached')
  await h.report(201)
  assert.equal(h.calls(), 201)
  assert.equal((await h.report(1)).call, 1, '200th cache miss must not clear the popular report')
  assert.equal(h.calls(), 201)
  assert.equal((await h.report(2)).page, 2)
  assert.equal(h.calls(), 202, 'the oldest unaccessed report should be evicted')
})

test('cache still deduplicates repeated filter requests', async () => {
  const h = harness()
  assert.equal((await h.report(12)).call, 1)
  assert.equal((await h.report(12)).call, 1)
  assert.equal(h.calls(), 1)
})
