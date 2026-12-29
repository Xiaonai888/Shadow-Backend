import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../src/services/contentVersion.service.js', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '')
  .replace(/^export /gm, '')

function fixture() {
  let reads = 0
  let writes = 0
  const rows = new Map()
  const db = {
    from(name) {
      assert.equal(name, 'content_versions')
      return {
        select() { return this },
        in(field, keys) {
          assert.equal(field, 'content_key')
          reads++
          return Promise.resolve({ data: keys.filter(key => rows.has(key)).map(key => ({ content_key: key, ...rows.get(key) })), error: null })
        },
        upsert(payload) {
          writes++
          for (const row of payload) rows.set(row.content_key, { version: row.version, updated_at: row.updated_at })
          return {
            async select() {
              return { data: payload, error: null }
            },
          }
        },
      }
    },
  }
  const scope = { supabase: db, markRequestDiagnostic() {}, console, Date, Map, Set, String, Number, Object, Array, Promise }
  runInNewContext(`${source}\nglobalThis.api={getContentVersions,bumpContentVersions,getContentVersionCacheStats}`, scope)
  return { api: scope.api, reads: () => reads, writes: () => writes, rows }
}

test('content versions preserve original batching, defaults and 60s warm reads', async () => {
  const f = fixture()
  const result = await f.api.getContentVersions(['Home', 'home', 'slides'])
  assert.equal(result.home.version, 1)
  assert.equal(result.slides.version, 1)
  assert.equal(f.reads(), 1)
  await f.api.getContentVersions(['slides', 'home'])
  assert.equal(f.reads(), 1)
  const defaults = await f.api.getContentVersions()
  assert.equal(Object.keys(defaults).length, 9)
  assert.equal(f.reads(), 2)
  assert.equal(f.api.getContentVersionCacheStats().ttl_ms, 60_000)
})

test('arbitrary public-version keys cannot accumulate indefinitely in process memory', async () => {
  const f = fixture()
  for (let index = 0; index < 1026; index++) {
    await f.api.getContentVersions([`random${index}`])
  }
  const stats = f.api.getContentVersionCacheStats()
  assert.equal(stats.max_entries, 1024)
  assert.equal(stats.entries, 1024)
  assert.equal(stats.fetched_at_entries, 1024)
  assert.equal(stats.pending_keys, 0)
  const before = f.reads()
  await f.api.getContentVersions(['random0'])
  assert.equal(f.reads(), before + 1, 'oldest key is refetched, not stored forever')
})

test('recently used keys survive eviction; reading does not refresh TTL', async () => {
  const f = fixture()
  for (let i = 0; i < 1024; i++) await f.api.getContentVersions([`key${i}`])
  await f.api.getContentVersions(['key0'])
  await f.api.getContentVersions(['extra'])
  const start = f.reads()
  await f.api.getContentVersions(['key0'])
  assert.equal(f.reads(), start, 'hot key remains cached')
  await f.api.getContentVersions(['key1'])
  assert.equal(f.reads(), start + 1, 'oldest untouched key was evicted')
})

test('mutation retains version increment and repopulates bounded cache', async () => {
  const f = fixture()
  assert.equal((await f.api.getContentVersions(['slides'])).slides.version, 1)
  assert.equal((await f.api.bumpContentVersions(['slides'])).slides.version, 2)
  assert.equal((await f.api.getContentVersions(['slides'])).slides.version, 2)
  assert.equal(f.reads(), 1)
  assert.equal(f.writes(), 1)
})
