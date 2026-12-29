import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../src/routes/contentVersions.routes.js', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '')
  .replace(/^export default router\s*$/gm, '')

function fixture() {
  const handlers = new Map()
  const loads = []
  const router = { get(path, _rateLimit, handler) { handlers.set(path, handler) } }
  const scope = {
    express: { Router: () => router },
    createRateLimit: () => (_req, _res, next) => next(),
    getContentVersions: async keys => { loads.push(keys); return { home: { version: 1 } } },
    console,
  }
  runInNewContext(source, scope)
  async function request(keys, path = '/content-versions') {
    const response = { statusCode: 200, headers: {}, body: null }
    const res = {
      set(key, value) { response.headers[key] = value; return this },
      status(code) { response.statusCode = code; return this },
      json(body) { response.body = body; return this },
    }
    await handlers.get(path)({ query: keys === undefined ? {} : { keys } }, res)
    return response
  }
  return { handlers, loads, request }
}

test('all 3 existing routes preserve success payload and cache headers', async () => {
  const f = fixture()
  for (const path of ['/content-versions', '/versions', '/version']) {
    const result = await f.request('home,slides', path)
    assert.equal(result.statusCode, 200)
    assert.equal(result.body.ok, true)
    assert.equal(result.body.versions.home.version, 1)
    assert.equal(result.headers['Cache-Control'], 'public, max-age=30, must-revalidate')
  }
  assert.equal(f.loads.length, 3)
  assert.equal(Array.from(f.loads[0]).join(','), 'home,slides')
  assert.equal((await f.request()).statusCode, 200)
  assert.equal(f.loads.at(-1), undefined)
})

test('32 public keys work, 33 keys reject before any DB load', async () => {
  const f = fixture()
  assert.equal((await f.request(Array.from({length: 32}, (_, i) => `k${i}`).join(','))).statusCode, 200)
  const before = f.loads.length
  const invalid = await f.request(Array.from({length: 33}, (_, i) => `k${i}`).join(','))
  assert.equal(invalid.statusCode, 400)
  assert.equal(invalid.body.code, 'CONTENT_VERSION_KEYS_TOO_LARGE')
  assert.equal(invalid.headers['Cache-Control'], 'no-store')
  assert.equal(f.loads.length, before)
})

test('oversized and malformed query values reject without DB work', async () => {
  const f = fixture()
  for (const value of ['x'.repeat(2049), 'x'.repeat(81), ['home', 'slides'], { bad: 'home' }]) {
    assert.equal((await f.request(value)).statusCode, 400)
  }
  assert.equal(f.loads.length, 0)
})
