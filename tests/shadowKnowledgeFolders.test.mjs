import test from 'node:test'
import assert from 'node:assert/strict'
import { createShadowKnowledgeFolders, normalizeKnowledgeFolderName } from '../src/services/shadowAi/knowledge/shadowKnowledgeFolders.service.js'
import { registerShadowKnowledgeFolderRoutes } from '../src/services/shadowAi/knowledge/shadowKnowledgeFolderRoutes.js'
import { registerShadowQaRoutes } from '../src/services/shadowAi/knowledge/shadowQaRouteConfig.js'

const actor = 'admin-one'
const uuid = n => '12345678-1234-1234-1234-' + String(n).padStart(12, '0')
const sameCode = suffix => ({ code: 'SHADOW_AI_KNOWLEDGE_FOLDER_' + suffix })

// In-memory PostgREST contract double: the SQL uniqueness constraint itself
// still needs confirmation on an isolated Supabase database.
function database() {
  const rows = [], calls = []
  let fail = null, serial = 0, linked = false
  const db = {
    from(table) {
      assert.equal(table, 'shadow_ai_knowledge_folders_v2')
      const state = { method: 'select', values: null, filters: [], fields: null, range: null, order: null, one: false }
      const builder = {
        select(fields) { state.fields = fields; return this },
        insert(values) { state.method = 'insert'; state.values = values; return this },
        update(values) { state.method = 'update'; state.values = values; return this },
        delete() { state.method = 'delete'; return this },
        eq(key, value) { state.filters.push([key, value]); return this },
        order(key, options) { state.order = { key, ...options }; return this },
        range(start, end) { state.range = [start, end]; return this },
        single() { state.one = true; return this },
        maybeSingle() { state.one = true; return this },
        async abortSignal(signal) {
          assert.ok(signal instanceof AbortSignal)
          calls.push(state)
          if (fail) { const error = fail; fail = null; return { error } }
          let hits = rows.filter(row => state.filters.every(([key, value]) => row[key] === value))
          if (state.method === 'insert' || state.method === 'update' && hits.length) {
            if (rows.some(row => row.name_key === state.values.name_key && !hitsForMutation(row))) return { error: { code: '23505' } }
          }
          function hitsForMutation(row) { return state.method === 'update' && hits.includes(row) }
          if (state.method === 'insert') {
            const row = { ...state.values, id: uuid(++serial), version: 1, created_at: '2026-12-18T00:00:00.000Z', updated_at: '2026-12-18T00:00:00.000Z' }
            rows.push(row); hits = [row]
          } else if (state.method === 'update') {
            hits.forEach(row => Object.assign(row, state.values))
          } else if (state.method === 'delete') {
            if (linked && hits.length) return { error: { code: '23503' } }
            for (const hit of hits) rows.splice(rows.indexOf(hit), 1)
          }
          if (state.order) hits.sort((a, b) => a.name_key < b.name_key ? -1 : a.name_key > b.name_key ? 1 : 0)
          if (state.range) hits = hits.slice(state.range[0], state.range[1] + 1)
          const data = hits.map(row => Object.fromEntries(state.fields.split(',').map(key => [key, row[key]])))
          return { data: state.one ? data[0] || null : data, error: null }
        },
      }
      return builder
    },
  }
  return { db, rows, calls, failNext: error => { fail = error }, link: () => { linked = true } }
}

test('normalizes compatible Unicode, case, whitespace; preserves Khmer', () => {
  assert.deepEqual(normalizeKnowledgeFolderName('  Ｒｅａｄｅｒ   Guide '), { name: 'Reader Guide', name_key: 'reader guide' })
  assert.equal(normalizeKnowledgeFolderName('អ្នកអាន').name_key, 'អ្នកអាន')
  for (const value of ['', '  ', null, 9, '../Reader', 'A\\B', 'A\u0000B', 'A\u202EB', '.', '..', 'a'.repeat(101)]) {
    assert.throws(() => normalizeKnowledgeFolderName(value), sameCode('INVALID'))
  }
})

test('persistent-store create/read/rename/delete with canonical name uniqueness and version protection', async () => {
  const mem = database(), service = createShadowKnowledgeFolders({ db: mem.db })
  const first = await service.create(actor, { name: 'Reader' })
  const second = await service.create(actor, { name: 'Author' })
  assert.equal(first.folder.version, 1)
  assert.equal(mem.rows[0].created_by, actor)
  assert.equal(first.folder.created_by, undefined)
  assert.equal((await service.read(actor, first.folder.id)).folder.name, 'Reader')
  await assert.rejects(service.create(actor, { name: ' reader  ' }), sameCode('DUPLICATE_NAME'))
  await assert.rejects(service.rename(actor, second.folder.id, { name: 'ＲＥＡＤＥＲ', expected_version: 1 }), sameCode('DUPLICATE_NAME'))
  const renamed = await service.rename(actor, first.folder.id, { name: 'Reader Guide', expected_version: 1 })
  assert.equal(renamed.folder.version, 2)
  await assert.rejects(service.rename(actor, first.folder.id, { name: 'Other', expected_version: 1 }), sameCode('CHANGED_OR_MISSING'))
  await assert.rejects(service.remove(actor, first.folder.id, { expected_version: 1 }), sameCode('CHANGED_OR_MISSING'))
  assert.equal((await service.remove(actor, first.folder.id, { expected_version: 2 })).deleted, true)
  await assert.rejects(service.read(actor, first.folder.id), sameCode('NOT_FOUND'))
  assert.equal((await service.read(actor, second.folder.id)).folder.name, 'Author')
})

test('concurrent equivalent names produce one success and one duplicate conflict', async () => {
  const mem = database(), service = createShadowKnowledgeFolders({ db: mem.db })
  const out = await Promise.allSettled([service.create(actor, { name: 'Reader' }), service.create(actor, { name: 'ＲＥＡＤＥＲ' })])
  assert.equal(out.filter(x => x.status === 'fulfilled').length, 1)
  assert.equal(out.find(x => x.status === 'rejected').reason.code, sameCode('DUPLICATE_NAME').code)
  assert.equal(mem.rows.length, 1)
})

test('lists only requested page with an extra bounded row; no unbounded list or private fields', async () => {
  const mem = database(), service = createShadowKnowledgeFolders({ db: mem.db })
  for (const name of ['C', 'A', 'B']) await service.create(actor, { name })
  const page1 = await service.list(actor, { limit: '2' })
  assert.deepEqual(page1.folders.map(r => r.name), ['A', 'B'])
  assert.equal(page1.has_more, true)
  assert.deepEqual(mem.calls.at(-1).range, [0, 2])
  const page2 = await service.list(actor, { limit: '2', page: '2' })
  assert.deepEqual(page2.folders.map(r => r.name), ['C'])
  assert.equal(page2.has_more, false)
  assert.doesNotMatch(mem.calls.at(-1).fields, /\*|created_by|updated_by|name_key/)
  assert.equal((await service.list(actor)).limit, 30)
})

test('rejects malformed queries, fields, identities, IDs and versions without touching DB', async () => {
  const mem = database(), service = createShadowKnowledgeFolders({ db: mem.db })
  for (const query of [{ page: '0' }, { limit: '101' }, { limit: ['1'] }, { page: '1001' }, { sort: 'anything' }]) {
    await assert.rejects(service.list(actor, query), sameCode('INVALID'))
  }
  await assert.rejects(service.create(actor, { name: 'X', created_by: 'spoofed' }), sameCode('INVALID'))
  await assert.rejects(service.read('', uuid(1)), sameCode('ADMIN_REQUIRED'))
  await assert.rejects(service.read(actor, 'not-an-id'), sameCode('INVALID'))
  await assert.rejects(service.rename(actor, uuid(1), { name: 'X', expected_version: '1' }), sameCode('INVALID'))
  assert.equal(mem.calls.length, 0)
})

test('generic database failure is hidden, foreign key restriction maps to nonempty', async () => {
  const mem = database(), service = createShadowKnowledgeFolders({ db: mem.db })
  mem.failNext({ code: '42P01', message: 'internal table details' })
  await assert.rejects(service.list(actor), sameCode('UNAVAILABLE'))
  const { folder } = await service.create(actor, { name: 'A' })
  mem.link()
  await assert.rejects(service.remove(actor, folder.id, { expected_version: 1 }), sameCode('NOT_EMPTY'))
  assert.equal(mem.rows.length, 1)
})

function routerHarness() {
  const routes = [], middleware = [], limits = [], authCalls = []
  const router = { use: fn => middleware.push(fn) }
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) router[method] = (path, ...handlers) => routes.push({ method, path, handlers })
  const rateLimit = options => {
    limits.push(options)
    const counts = new Map()
    return (req, res, next) => {
      const key = options.keyGenerator(req)
      const count = (counts.get(key) || 0) + 1
      counts.set(key, count)
      return count > options.limit ? res.status(429).json(options.message) : next()
    }
  }
  const requireAdminPermission = permission => (req, res, next) => {
    authCalls.push(permission)
    if (!req.admin) return res.status(401).json({ ok: false })
    if (req.admin.permission !== 'all' && req.admin.permission !== permission) return res.status(403).json({ ok: false })
    return next()
  }
  async function request(method, path, options = {}) {
    const route = routes.find(x => x.method === method && x.path === path)
    assert.ok(route, method + ' ' + path)
    const req = { ip: 'test-ip', query: {}, params: { id: uuid(1) }, is: type => options.contentType !== 'text/plain' && type === 'application/json', ...options }
    const res = { statusCode: 200, headers: {}, set(key, value) { this.headers[key] = value; return this }, status(code) { this.statusCode = code; return this }, json(value) { this.body = value; return this } }
    const handlers = [...middleware, ...route.handlers]
    let i = 0
    const next = () => handlers[i++]?.(req, res, next)
    await next()
    return res
  }
  return { router, routes, limits, authCalls, rateLimit, ipKeyGenerator: ip => ip, requireAdminPermission, request }
}
function install(h, service) { registerShadowKnowledgeFolderRoutes({ ...h, folders: service }) }
const owner = { admin_id: actor, role: 'owner', permission: 'all' }
const manager = { admin_id: 'manager', role: 'staff', permission: 'all' }
const viewer = { admin_id: 'viewer', role: 'staff', permission: 'system_control.view' }

test('original Q&A registration remains identical and new routes use separate limiter budgets', () => {
  const h = routerHarness(), calls = {}
  for (const name of ['read','version','history','preview','publish','rollback','test','batch','academyPreview','wordPreview','readApprovedCases','replaceApprovedCases']) calls[name] = () => {}
  registerShadowQaRoutes({ ...h, handlers: calls })
  const old = [...h.routes]
  assert.equal(old.length, 12)
  install(h, createShadowKnowledgeFolders({ db: database().db }))
  assert.deepEqual(h.routes.slice(0, 12), old)
  assert.deepEqual(h.routes.slice(12).map(({ method, path }) => [method, path]), [['get','/folders'],['get','/folders/:id'],['post','/folders'],['patch','/folders/:id'],['delete','/folders/:id']])
  assert.deepEqual(h.limits.map(x => x.limit), [30,15,6,3,30,15,6])
})

test('route permissions and body guards, owner-only delete, privacy and HTTP response contracts', async () => {
  const h = routerHarness(), mem = database()
  install(h, createShadowKnowledgeFolders({ db: mem.db }))
  assert.equal((await h.request('get', '/folders')).statusCode, 401)
  assert.equal((await h.request('post', '/folders', { admin: viewer, body: { name: 'A' } })).statusCode, 403)
  assert.equal((await h.request('post', '/folders', { admin: manager, body: { name: 'A' }, contentType: 'text/plain' })).statusCode, 415)
  const result = await h.request('post', '/folders', { admin: manager, body: { name: 'A' } })
  assert.equal(result.statusCode, 201)
  assert.equal(result.body.ok, true)
  assert.equal(result.headers['Cache-Control'], 'private, no-store')
  assert.equal((await h.request('get', '/folders', { admin: viewer })).statusCode, 200)
  assert.equal((await h.request('delete', '/folders/:id', { admin: manager, body: { expected_version: 1 } })).statusCode, 403)
  assert.equal((await h.request('patch', '/folders/:id', { admin: manager, body: { name: 'B', expected_version: 1 } })).body.folder.name, 'B')
  assert.equal((await h.request('post', '/folders', { admin: manager, body: { name: ' b ' } })).body.code, sameCode('DUPLICATE_NAME').code)
  const deleted = await h.request('delete', '/folders/:id', { admin: owner, body: { expected_version: 2 } })
  assert.equal(deleted.statusCode, 200)
  assert.equal(deleted.body.deleted, true)
  assert.equal(mem.rows.length, 0)
})

test('pre-auth rate limiter stops abusive requests; per-admin read and write budgets apply', async () => {
  const h = routerHarness()
  install(h, createShadowKnowledgeFolders({ db: database().db }))
  for (let i = 0; i < 30; i++) assert.equal((await h.request('get', '/folders')).statusCode, 401)
  assert.equal((await h.request('get', '/folders')).statusCode, 429)
  assert.equal(h.authCalls.length, 30)
  for (let i = 0; i < 15; i++) assert.equal((await h.request('get', '/folders', { ip: 'read-ip', admin: viewer })).statusCode, 200)
  assert.equal((await h.request('get', '/folders', { ip: 'read-ip', admin: viewer })).statusCode, 429)
  for (let i = 0; i < 6; i++) assert.equal((await h.request('post', '/folders', { ip: 'write-ip', admin: manager, body: { name: 'n' + i } })).statusCode, 201)
  assert.equal((await h.request('post', '/folders', { ip: 'write-ip', admin: manager, body: { name: 'blocked' } })).statusCode, 429)
})
