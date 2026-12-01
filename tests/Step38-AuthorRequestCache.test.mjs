import test from 'node:test'
import assert from 'node:assert/strict'
import { serveAuthorCachedJson, updateAuthorRequestCache, invalidateAuthorRequestCache } from '../src/services/authorRequestCache.service.js'

const namespace = 'step38-test'
function read(handler, { userId = 'author-a', variant = '', ttlMs = 60000 } = {}) {
  const result = { status: 200, headers: {} }
  const res = {
    set(key, value) { result.headers[key] = value; return this },
    status(code) { result.status = code; return this },
    json(body) { result.body = body; return body },
  }
  return serveAuthorCachedJson({ req: { user: { user_id: userId } }, res, namespace, variant, ttlMs, handler }).then(() => result)
}
function reset() { invalidateAuthorRequestCache({ namespace }) }
function deferred() { let resolve; const promise = new Promise(r => { resolve = r }); return { promise, resolve } }

test('coalesces same key and isolates author and variant', async () => {
  reset()
  let calls = 0
  const handler = async (req, res) => res.json({ n: ++calls, user: req.user.user_id })
  const [a, b] = await Promise.all([read(handler), read(handler)])
  assert.deepEqual(a.body, b.body)
  assert.equal((await read(handler)).body.n, 1)
  assert.equal((await read(handler, { userId: 'author-b' })).body.user, 'author-b')
  assert.equal((await read(handler, { variant: 'other' })).body.n, 3)
  assert.equal(a.headers['Cache-Control'], 'private, no-store')
})

test('invalidation retries both in-flight readers and does not return old data', async () => {
  reset()
  const gate = deferred()
  let calls = 0
  const handler = async (_req, res) => {
    const n = ++calls
    if (n === 1) await gate.promise
    return res.json({ n })
  }
  const a = read(handler), b = read(handler)
  invalidateAuthorRequestCache({ namespace, userId: 'author-a' })
  gate.resolve()
  assert.equal((await a).body.n, 2)
  assert.equal((await b).body.n, 2)
  assert.equal(calls, 2)
})

test('expired cache does not hide a failed refresh', async () => {
  reset()
  const realNow = Date.now
  let now = realNow()
  Date.now = () => now
  try {
    await read(async (_req, res) => res.json({ n: 1 }), { ttlMs: 10 })
    now += 11
    const response = await read(async (_req, res) => res.status(500).json({ ok: false }), { ttlMs: 10 })
    assert.equal(response.status, 500)
    assert.deepEqual(response.body, { ok: false })
  } finally { Date.now = realNow }
})

test('oversized results are delivered but not retained', async () => {
  reset()
  let calls = 0
  const handler = async (_req, res) => res.json({ n: ++calls, text: 'x'.repeat(530000) })
  assert.equal((await read(handler)).body.n, 1)
  assert.equal((await read(handler)).body.n, 2)
})

test('aggregate byte cap evicts oldest entries', async () => {
  reset()
  let calls = 0
  const handler = async (_req, res) => res.json({ n: ++calls, text: 'x'.repeat(500000) })
  const realNow = Date.now
  let now = realNow()
  Date.now = () => now++
  try {
    for (let i = 0; i < 18; i++) await read(handler, { variant: String(i) })
    assert.equal((await read(handler, { variant: '17' })).body.n, 18)
    assert.equal((await read(handler, { variant: '0' })).body.n, 19)
  } finally { Date.now = realNow }
})

test('targeted update preserves other authors and variants', async () => {
  reset()
  let calls = 0
  const handler = async (_req, res) => res.json({ n: ++calls })
  await read(handler)
  await read(handler, { userId: 'author-b' })
  assert.equal(updateAuthorRequestCache({ namespace, userId: 'author-a', updater: b => ({ ...b, n: 42 }) }), true)
  assert.equal((await read(handler)).body.n, 42)
  assert.equal((await read(handler, { userId: 'author-b' })).body.n, 2)
})
