import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { createShadowKnowledgeWordFiles, createShadowKnowledgeWordStorage, normalizeKnowledgeWordName,
  registerShadowKnowledgeWordRoutes, KNOWLEDGE_WORD_MIME } from '../src/services/shadowAi/knowledge/shadowKnowledgeWordFiles.service.js'
import { registerShadowQaRoutes } from '../src/services/shadowAi/knowledge/shadowQaRouteConfig.js'
import { registerShadowKnowledgeFolderRoutes } from '../src/services/shadowAi/knowledge/shadowKnowledgeFolderRoutes.js'
import { ADMIN_MEDIA_PREFIXES } from '../src/services/adminMediaStorage.service.js'

const uuid = n => '12345678-1234-1234-1234-' + String(n).padStart(12, '0')
const actor = 'admin-one', other = 'admin-two', folder = uuid(1), folder2 = uuid(2)
const code = suffix => ({ code: 'SHADOW_AI_KNOWLEDGE_WORD_' + suffix })
const digest = buffer => createHash('sha256').update(buffer).digest('hex')
const file = (name, n = 1, size = 50) => ({ name, size_bytes: size, sha256: digest(String(n)) })
const input = (n, ...files) => ({ batch_id: uuid(n), files })

// PostgREST contract double, including SQL uniqueness and atomic bulk insert.
// Does not substitute for a staging Supabase migration/role test.
function database() {
  const rows = [], calls = []
  let fail = null
  const db = {
    from(table) {
      assert.ok(['shadow_ai_knowledge_word_files_v2', 'shadow_ai_knowledge_folders_v2'].includes(table))
      const q = { method: 'select', fields: '', filters: [], orders: [], one: false, table }
      const b = {
        select(fields) { q.fields = fields; return this },
        insert(values) { q.method = 'insert'; q.values = values; return this },
        update(values) { q.method = 'update'; q.values = values; return this },
        delete() { q.method = 'delete'; return this },
        eq(key, value) { q.filters.push(row => row[key] === value); return this },
        in(key, values) { q.filters.push(row => values.includes(row[key])); return this },
        order(key, opts) { q.orders.push([key, opts.ascending]); return this },
        range(start, end) { q.range = [start, end]; return this },
        limit(limit) { q.limit = limit; return this },
        maybeSingle() { q.one = true; return this },
        async abortSignal(signal) {
          assert.ok(signal instanceof AbortSignal)
          calls.push(q)
          if (fail) { const error = fail; fail = null; return { error } }
          const source = table.endsWith('folders_v2') ? [{ id: folder }, { id: folder2 }] : rows
          let hits = source.filter(row => q.filters.every(fn => fn(row)))
          if (q.method === 'insert') {
            const fresh = q.values.map(row => ({ ready_at: null, ...row }))
            for (const [i, row] of fresh.entries()) {
              if (![folder, folder2].includes(row.folder_id)) return { error: { code: '23503' } }
              if ([...rows, ...fresh.slice(0, i)].some(x => x.id === row.id || x.folder_id === row.folder_id &&
                (x.name_key === row.name_key || x.sha256 === row.sha256 ||
                  (x.created_by === row.created_by && x.batch_id === row.batch_id && x.batch_slot === row.batch_slot)))) return { error: { code: '23505' } }
            }
            rows.push(...fresh); hits = fresh
          } else if (q.method === 'update') hits.forEach(row => Object.assign(row, q.values))
          else if (q.method === 'delete') hits.forEach(row => rows.splice(rows.indexOf(row), 1))
          if (q.orders.length) hits.sort((a, b) => {
            for (const [key, asc] of q.orders) if (a[key] !== b[key]) return (a[key] < b[key] ? -1 : 1) * (asc ? 1 : -1)
            return 0
          })
          if (q.range) hits = hits.slice(q.range[0], q.range[1] + 1)
          if (q.limit) hits = hits.slice(0, q.limit)
          assert.ok(q.fields && !q.fields.includes('*'))
          const data = hits.map(row => Object.fromEntries(q.fields.split(',').map(key => [key, row[key]])))
          return { data: q.one ? data[0] || null : data, error: null }
        },
      }
      return b
    },
  }
  return { db, rows, calls, failNext(error) { fail = error } }
}
function setup() {
  const mem = database(), calls = { signed: [], verified: [], removed: [], download: [] }
  let time = Date.parse('2026-12-18T00:00:00Z'), serial = 100
  const storage = {
    checkConfig() {},
    async signUpload(row, seconds) { calls.signed.push([row.id, seconds]); return { upload_url: 'mock-upload-' + row.id, upload_headers: { 'If-None-Match': '*' } } },
    async signDownload(row) { calls.download.push(row.id); return { download_url: 'mock-download-' + row.id, expires_in: 120 } },
    async verify(row) { calls.verified.push(row.id) },
    async remove(row) { calls.removed.push(row.id) },
  }
  const service = createShadowKnowledgeWordFiles({ db: mem.db, storage, now: () => new Date(time), makeId: () => uuid(++serial) })
  return { ...mem, dbCalls: mem.calls, service, calls, storage, advance: seconds => { time += seconds * 1000 } }
}

test('normalizes names without losing Khmer; rejects paths, controls, wrong suffix and unpaired surrogate', () => {
  assert.deepEqual(normalizeKnowledgeWordName('  Ｒｅａｄｅｒ   Guide.DOCX '), { name: 'Reader Guide.DOCX', name_key: 'reader guide.docx' })
  assert.equal(normalizeKnowledgeWordName('អ្នកអាន.docx').name, 'អ្នកអាន.docx')
  for (const name of ['.docx', 'a.doc', '../a.docx', 'a\\b.docx', 'a\u0000.docx', 'a\u202E.docx', 'a\uD800.docx', 'a'.repeat(201) + '.docx']) {
    assert.throws(() => normalizeKnowledgeWordName(name), code('INVALID'))
  }
})

test('one prepare reserves five files in a single bulk insert, no file bytes or public URL in DB', async () => {
  const a = setup(), request = input(10, ...Array.from({ length: 5 }, (_, i) => file('file' + i + '.docx', i)))
  const result = await a.service.prepare(actor, folder, request)
  assert.equal(result.files.length, 5)
  assert.ok(result.files.every(row => row.status === 'pending' && row.upload_url && row.upload_headers['If-None-Match'] === '*'))
  assert.equal(a.calls.signed.length, 5)
  assert.equal(a.calls.signed[0][1], 300)
  assert.equal(a.rows.length, 5)
  assert.equal(a.dbCalls.filter(q => q.method === 'insert').length, 1)
  assert.equal(a.calls.verified.length, 0)
  assert.ok(a.rows.every(row => !row.upload_url && !row.content && !row.text))
})

test('duplicate normalized name or hash rejects the entire batch, but not across folders', async () => {
  const a = setup()
  await a.service.prepare(actor, folder, input(10, file('Reader.docx', 1)))
  await assert.rejects(a.service.prepare(actor, folder, input(11, file('Ｒｅａｄｅｒ.DOCX', 2), file('new.docx', 3))), code('DUPLICATE_FILE'))
  await assert.rejects(a.service.prepare(actor, folder, input(12, file('other.docx', 1))), code('DUPLICATE_FILE'))
  assert.equal(a.rows.length, 1)
  await a.service.prepare(actor, folder2, input(13, file('reader.docx', 1)))
  assert.equal(a.rows.length, 2)
})

test('same batch is idempotent including concurrent retries; disjoint concurrent reuse conflicts', async () => {
  const a = setup(), req = input(10, file('a.docx'), file('b.docx', 2))
  const [first, second] = await Promise.all([a.service.prepare(actor, folder, req), a.service.prepare(actor, folder, req)])
  assert.deepEqual(first.files.map(f => f.id), second.files.map(f => f.id))
  assert.equal(a.rows.length, 2)
  const concurrent = await Promise.allSettled([
    a.service.prepare(actor, folder, input(11, file('c.docx', 3))),
    a.service.prepare(actor, folder, input(11, file('d.docx', 4))),
  ])
  assert.equal(concurrent.filter(r => r.status === 'fulfilled').length, 1)
  assert.equal(concurrent.find(r => r.status === 'rejected').reason.code, code('BATCH_CONFLICT').code)
  assert.equal(a.rows.length, 3)
})

test('strict validation avoids DB work, including duplicate names/content within a batch', async () => {
  const a = setup()
  for (const req of [
    input(10), input(10, ...Array.from({ length: 6 }, (_, i) => file(i + '.docx', i))),
    input(10, file('a.docx', 1, 2097153)), input(10, { ...file('a.docx'), body: 'data' }),
    input(10, { ...file('a.docx'), sha256: 'wrong' }),
  ]) await assert.rejects(a.service.prepare(actor, folder, req), code('INVALID'))
  await assert.rejects(a.service.prepare(actor, folder, input(10, file('a.docx'), file('A.docx', 2))), code('DUPLICATE_FILE'))
  await assert.rejects(a.service.prepare(actor, folder, input(10, file('a.docx'), file('b.docx'))), code('DUPLICATE_FILE'))
  assert.equal(a.dbCalls.length, 0)
  await assert.rejects(a.service.prepare(actor, uuid(77), input(10, file('a.docx'))), code('FOLDER_NOT_FOUND'))
  await assert.rejects(a.service.list(actor, folder, { limit: '101' }), code('INVALID'))
  await assert.rejects(a.service.list(actor, folder, { page: '1001' }), code('INVALID'))
})

test('only the uploader may finalize; failed verification does not publish, retry is idempotent', async () => {
  const a = setup(), { files } = await a.service.prepare(actor, folder, input(10, file('a.docx'), file('b.docx', 2)))
  const ids = files.map(f => f.id)
  await assert.rejects(a.service.finalize(other, folder, { ids }), code('NOT_FOUND'))
  await assert.rejects(a.service.finalize(actor, folder2, { ids }), code('NOT_FOUND'))
  await assert.rejects(a.service.download(actor, folder, ids[0]), code('NOT_FOUND'))
  const verify = a.storage.verify
  a.storage.verify = async row => { await verify(row); if (row.id === ids[1]) throw Object.assign(new Error('sensitive'), code('CONTENT_MISMATCH'), { statusCode: 422 }) }
  const result = await a.service.finalize(actor, folder, { ids })
  assert.equal(result.files[0].status, 'ready')
  assert.deepEqual(result.files[1], { id: ids[1], status: 'failed', code: code('CONTENT_MISMATCH').code })
  assert.equal(a.rows[1].status, 'pending')
  a.storage.verify = verify
  const retry = await a.service.finalize(actor, folder, { ids })
  assert.ok(retry.files.every(f => f.status === 'ready'))
  assert.equal(a.calls.verified.filter(id => id === ids[0]).length, 1)
  assert.equal((await a.service.download(other, folder, ids[0])).expires_in, 120)
})

test('concurrent verification is bounded and expired reservation can be finalized but not re-signed', async () => {
  const a = setup(), req = input(10, file('a.docx')), { files } = await a.service.prepare(actor, folder, req)
  a.advance(301)
  const retry = await a.service.prepare(actor, folder, req)
  assert.equal(retry.files[0].upload_url, undefined)
  let release
  a.storage.verify = () => new Promise(resolve => { release = resolve })
  const ids = [files[0].id], first = a.service.finalize(actor, folder, { ids })
  await new Promise(resolve => setImmediate(resolve))
  await assert.rejects(a.service.finalize(actor, folder, { ids }), code('BUSY'))
  release()
  assert.equal((await first).files[0].status, 'ready')
  assert.equal(a.calls.signed.length, 1)
})

test('list is paginated, folder scoped, and never exposes storage key, hash or other admin ID', async () => {
  const a = setup()
  await a.service.prepare(actor, folder, input(10, file('a.docx'), file('b.docx', 2), file('c.docx', 3)))
  await a.service.prepare(actor, folder2, input(11, file('d.docx', 4)))
  const first = await a.service.list(other, folder, { limit: '2' })
  const second = await a.service.list(other, folder, { limit: '2', page: '2' })
  assert.equal(first.has_more, true)
  assert.equal(second.has_more, false)
  assert.equal(first.files.length + second.files.length, 3)
  assert.ok(first.files.every(f => !f.upload_url && !f.sha256 && !f.created_by && !f.batch_id && !f.can_finalize))
  assert.ok((await a.service.list(actor, folder)).files.every(f => f.can_finalize && f.batch_id))
  await assert.rejects(a.service.list(actor, uuid(77)), code('FOLDER_NOT_FOUND'))
  a.failNext({ code: '42P01', message: 'private error' })
  await assert.rejects(a.service.list(actor, folder), code('UNAVAILABLE'))
})

test('remove waits for expiry and grace, retains reservation if R2 delete fails, then retries', async () => {
  const a = setup(), { files } = await a.service.prepare(actor, folder, input(10, file('a.docx')))
  const ids = [files[0].id]
  assert.equal((await a.service.remove(actor, folder, { ids })).files[0].code, code('DELETE_WAIT').code)
  assert.equal(a.calls.removed.length, 0)
  a.advance(1200)
  const remove = a.storage.remove
  a.storage.remove = async () => { throw new Error('R2 private failure') }
  assert.equal((await a.service.remove(actor, folder, { ids })).files[0].code, code('UNAVAILABLE').code)
  assert.equal(a.rows[0].status, 'deleting')
  await assert.rejects(a.service.prepare(actor, folder, input(11, file('a.docx'))), code('DUPLICATE_FILE'))
  a.storage.remove = remove
  assert.equal((await a.service.remove(actor, folder, { ids })).files[0].status, 'deleted')
  assert.equal(a.rows.length, 0)
  assert.equal(a.calls.removed.length, 1)
})

function storageHarness() {
  const sample = Buffer.from('PK\u0003\u0004Word fixture'), row = { folder_id: folder, id: uuid(500), name: 'Reader.docx', size_bytes: sample.length, sha256: digest(sample) }
  const cfg = { accountId: 'test-account', bucket: 'private-test-bucket', accessKeyId: 'test-key', secretAccessKey: 'test-secret' }
  const key = ADMIN_MEDIA_PREFIXES.knowledgeWord + folder + '/' + row.id + '.docx'
  const calls = [], signs = [], state = { read: sample, hash: row.sha256, headSize: sample.length, getSize: sample.length, type: KNOWLEDGE_WORD_MIME, invalid: false, wrongHost: false, omitHeader: false }
  class Command { constructor(input) { this.input = input } }
  class S3Client { constructor(options) { this.options = options } destroy() {} }
  class PutObjectCommand extends Command {}
  class GetObjectCommand extends Command {}
  class HeadObjectCommand extends Command {}
  class DeleteObjectCommand extends Command {}
  const storage = createShadowKnowledgeWordStorage({
    config: () => cfg,
    loadSdk: async () => ({ S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand }),
    loadPresigner: async () => ({ getSignedUrl: async (client, command, opts) => {
      signs.push({ client, command, opts })
      const url = new URL('https://' + (state.wrongHost ? 'wrong.example' : cfg.accountId + '.r2.cloudflarestorage.com') + '/' + cfg.bucket + '/' + key)
      url.searchParams.set('X-Amz-SignedHeaders', state.omitHeader ? 'host' : ['host', ...opts.signableHeaders].join(';'))
      url.searchParams.set('X-Amz-Expires', opts.expiresIn)
      url.searchParams.set('X-Amz-Signature', 'mock-signature')
      return url.href
    } }),
    send: async (config, command) => {
      assert.equal(config, cfg)
      calls.push(command)
      assert.equal(command.input.Key, key)
      assert.equal(command.input.Bucket, cfg.bucket)
      if (command instanceof HeadObjectCommand) return { ContentLength: state.headSize, ContentType: state.type, ETag: '"etag"' }
      if (command instanceof GetObjectCommand) return { ContentLength: state.getSize, ETag: '"etag"', Body: Readable.from([state.read]) }
      return {}
    },
    loadExtractor: async () => async buffer => {
      assert.deepEqual(buffer, sample)
      if (state.invalid) throw Object.assign(new Error('invalid docx'), { code: 'SHADOW_AI_QA_WORD_INVALID' })
      return 'Q: Test\nA: Test'
    },
  })
  return { sample, row, cfg, key, calls, signs, state, storage }
}

test('private direct PUT signs exact path, content length/type, create-only and attachment headers; rejects wrong signature scope', async () => {
  const h = storageHarness()
  const result = await h.storage.signUpload(h.row, 300)
  assert.equal(new URL(result.upload_url).hostname, h.cfg.accountId + '.r2.cloudflarestorage.com')
  assert.equal(result.upload_headers['If-None-Match'], '*')
  assert.equal(h.signs[0].command.input.ContentLength, h.row.size_bytes)
  assert.equal(h.signs[0].command.input.IfNoneMatch, '*')
  assert.equal(h.signs[0].client.options.requestChecksumCalculation, 'WHEN_REQUIRED')
  assert.deepEqual([...h.signs[0].opts.signableHeaders], ['content-type', 'content-length', 'if-none-match', 'content-disposition'])
  assert.equal((await h.storage.signDownload(h.row)).expires_in, 120)
  h.state.omitHeader = true
  await assert.rejects(h.storage.signUpload(h.row, 300), code('STORAGE_UNAVAILABLE'))
  h.state.omitHeader = false; h.state.wrongHost = true
  await assert.rejects(h.storage.signUpload(h.row, 300), code('STORAGE_UNAVAILABLE'))
})

test('verification checks actual R2 size, type, conditional read, bounded body, hash and DOCX parser', async () => {
  const h = storageHarness()
  await h.storage.verify(h.row)
  assert.equal(h.calls[1].input.IfMatch, '"etag"')
  h.state.headSize++
  await assert.rejects(h.storage.verify(h.row), code('CONTENT_MISMATCH'))
  h.state.headSize--
  h.state.type = 'text/plain'
  await assert.rejects(h.storage.verify(h.row), code('CONTENT_MISMATCH'))
  h.state.type = KNOWLEDGE_WORD_MIME
  h.state.getSize++
  await assert.rejects(h.storage.verify(h.row), code('CONTENT_MISMATCH'))
  h.state.getSize--
  h.state.read = Buffer.concat([h.sample, Buffer.from('extra')])
  await assert.rejects(h.storage.verify(h.row), code('CONTENT_MISMATCH'))
  h.state.read = Buffer.alloc(h.sample.length, 1)
  await assert.rejects(h.storage.verify(h.row), code('CONTENT_MISMATCH'))
  h.state.read = h.sample
  h.state.invalid = true
  await assert.rejects(h.storage.verify(h.row), code('INVALID_DOCX'))
  await h.storage.remove(h.row)
  assert.equal(h.calls.at(-1).constructor.name, 'DeleteObjectCommand')
})

function routerHarness() {
  const routes = [], middleware = [], auth = [], limits = []
  const router = { use: f => middleware.push(f) }
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) router[method] = (path, ...handlers) => routes.push({ method, path, handlers })
  const rateLimit = options => {
    limits.push(options)
    const counts = new Map()
    return (req, res, next) => {
      const key = options.keyGenerator(req), n = (counts.get(key) || 0) + 1
      counts.set(key, n)
      return n > options.limit ? res.status(429).json(options.message) : next()
    }
  }
  const requireAdminPermission = permission => (req, res, next) => {
    auth.push(permission)
    if (!req.admin) return res.status(401).json({ ok: false })
    if (req.admin.permission !== 'all' && req.admin.permission !== permission) return res.status(403).json({ ok: false })
    return next()
  }
  const request = async (method, path, extra = {}) => {
    const route = routes.find(r => r.method === method && r.path === path)
    assert.ok(route)
    const req = { ip: 'ip', query: {}, params: { id: folder, fileId: uuid(100) }, is: type => extra.contentType !== 'text/plain' && type === 'application/json', ...extra }
    const res = { statusCode: 200, headers: {}, set(key, value) { this.headers[key] = value; return this }, status(value) { this.statusCode = value; return this }, json(body) { this.body = body; return this } }
    const handlers = [...middleware, ...route.handlers]; let i = 0
    const next = () => handlers[i++]?.(req, res, next)
    await next()
    return res
  }
  return { routes, router, rateLimit, ipKeyGenerator: ip => ip, requireAdminPermission, request, auth, limits }
}
const OWNER = { admin_id: actor, role: 'owner', permission: 'all' }
const STAFF = { admin_id: actor, role: 'staff', permission: 'all' }
const VIEWER = { admin_id: other, role: 'staff', permission: 'system_control.view' }
const base = '/folders/:id/files'

test('all new routes follow existing Q&A and folder routes, with separate limiter budgets', () => {
  const h = routerHarness(), handlers = {}, folders = {}
  for (const name of ['read','version','history','preview','publish','rollback','test','batch','academyPreview','wordPreview','readApprovedCases','replaceApprovedCases']) handlers[name] = () => {}
  for (const name of ['list','read','create','rename','remove']) folders[name] = () => {}
  registerShadowQaRoutes({ ...h, handlers })
  registerShadowKnowledgeFolderRoutes({ ...h, folders })
  const original = [...h.routes]
  registerShadowKnowledgeWordRoutes({ ...h, files: setup().service })
  assert.deepEqual(h.routes.slice(0, original.length), original)
  assert.equal(h.routes.length, original.length + 5)
  assert.deepEqual(h.limits.slice(-4).map(x => x.limit), [40,20,10,3])
})

test('route auth, permission, owner-only remove, privacy and pre-auth/per-admin limits', async () => {
  const h = routerHarness(), a = setup()
  registerShadowKnowledgeWordRoutes({ ...h, files: a.service })
  assert.equal((await h.request('get', base)).statusCode, 401)
  assert.equal((await h.request('post', base + '/prepare', { admin: VIEWER, body: input(10, file('a.docx')) })).statusCode, 403)
  assert.equal((await h.request('post', base + '/prepare', { admin: STAFF, contentType: 'text/plain', body: {} })).statusCode, 415)
  assert.equal((await h.request('post', base + '/prepare', { admin: STAFF, body: { bad: 'x'.repeat(8193) } })).statusCode, 413)
  const prep = await h.request('post', base + '/prepare', { admin: STAFF, body: input(10, file('a.docx')) })
  assert.equal(prep.body.ok, true)
  assert.equal(prep.headers['Cache-Control'], 'private, no-store')
  const ids = [prep.body.files[0].id]
  assert.equal((await h.request('post', base + '/remove', { admin: STAFF, body: { ids } })).statusCode, 403)
  assert.equal((await h.request('post', base + '/finalize', { admin: STAFF, body: { ids } })).body.files[0].status, 'ready')
  assert.equal((await h.request('get', base + '/:fileId/download', { admin: VIEWER, params: { id: folder, fileId: ids[0] } })).body.ok, true)
  a.advance(1200)
  assert.equal((await h.request('post', base + '/remove', { admin: OWNER, body: { ids } })).body.files[0].status, 'deleted')
  for (let i = 0; i < 40; i++) assert.equal((await h.request('get', base, { ip: 'abusive' })).statusCode, 401)
  const count = h.auth.length
  assert.equal((await h.request('get', base, { ip: 'abusive' })).statusCode, 429)
  assert.equal(h.auth.length, count)
  for (let i = 0; i < 19; i++) assert.equal((await h.request('get', base, { ip: 'other', admin: VIEWER })).statusCode, 200)
  assert.equal((await h.request('get', base, { ip: 'other', admin: VIEWER })).statusCode, 429)
})

test('installed AWS SDK can form an offline create-only signed PUT', async t => {
  try { await import('@aws-sdk/client-s3'); await import('@aws-sdk/s3-request-presigner') }
  catch (error) { if (error.code === 'ERR_MODULE_NOT_FOUND') return t.skip('Repository dependencies are not installed in this test environment'); throw error }
  const storage = createShadowKnowledgeWordStorage({ config: () => ({
    accountId: 'test-account', bucket: 'private-test-bucket', accessKeyId: 'test-key', secretAccessKey: 'test-secret',
  }) })
  const result = await storage.signUpload({ folder_id: folder, id: uuid(500), name: 'Test.docx', size_bytes: 50 }, 300)
  assert.ok(result.upload_url)
  assert.equal(result.upload_headers['If-None-Match'], '*')
})

test('installed DOCX parser validates a small real ZIP document; invalid ZIP remains rejected', async t => {
  let zip, xml
  try { [zip, xml] = await Promise.all([import('yauzl'), import('saxes')]) }
  catch (error) { if (error.code === 'ERR_MODULE_NOT_FOUND') return t.skip('Repository dependencies are not installed in this test environment'); throw error }
  const { createShadowQaDocxExtractor } = await import('../src/services/shadowAi/knowledge/shadowQaDocxExtractor.js')
  const extract = createShadowQaDocxExtractor({ yauzl: zip.default || zip, SaxesParser: xml.SaxesParser })
  const docx = Buffer.from('UEsDBBQAAAAIAH2pll2Z38TAgwAAAMkAAAARAAAAd29yZC9kb2N1bWVudC54bWxtjlEKwjAMhq8ydoBl+OBDqRUfPIBHqG3dBk0T0krn7V0FFcSX7yfJB390VZ7cHUMq3YoxZVUP/VwKK4Ds5oA2D8QhbbcbCdqyjTJBJfEs5ELOS5owwm4c94B2Sb3RVV3JP1pygzQUc1HdebXIMRw1tEWjvMi/7unjDn9ceBfA93nzBFBLAQIUAxQAAAAIAH2pll2Z38TAgwAAAMkAAAARAAAAAAAAAAAAAACAAQAAAAB3b3JkL2RvY3VtZW50LnhtbFBLBQYAAAAAAQABAD8AAACyAAAAAAA=', 'base64')
  assert.equal(await extract(docx), 'Q: Example?\nA: Example.')
  await assert.rejects(extract(Buffer.from('not a ZIP')), { code: 'SHADOW_AI_QA_WORD_INVALID' })
})
