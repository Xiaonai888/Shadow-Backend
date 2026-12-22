import { createHash, randomUUID } from 'node:crypto'
import { ADMIN_MEDIA_PREFIXES, getAdminMediaConfig, sendAdminMedia, isMissingAdminMediaObject } from '../../adminMediaStorage.service.js'
import { createShadowQaDocxExtractor } from './shadowQaDocxExtractor.js'

const TABLE = 'shadow_ai_knowledge_word_files_v2'
const FOLDER_TABLE = 'shadow_ai_knowledge_folders_v2'
const FIELDS = 'id,folder_id,name,name_key,size_bytes,sha256,batch_id,created_by,created_at,expires_at,ready_at,status'
const LIST_FIELDS = 'id,folder_id,name,size_bytes,status,created_by,created_at,expires_at,ready_at,batch_id'
const PREFIX = 'SHADOW_AI_KNOWLEDGE_WORD_'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
const HASH = /^[a-f0-9]{64}$/u
export const KNOWLEDGE_WORD_LIMITS = Object.freeze({ bytes: 2097152, batch: 5, uploadSeconds: 300, deleteGraceSeconds: 900, page: 30, maxPageSize: 100 })
const { bytes: MAX_BYTES, batch: MAX_BATCH, uploadSeconds, deleteGraceSeconds } = KNOWLEDGE_WORD_LIMITS
export const KNOWLEDGE_WORD_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

const fault = (code, statusCode) => Object.assign(new Error(PREFIX + code), { code: PREFIX + code, statusCode })
const bad = () => fault('INVALID', 400)
function exact(value, required, optional = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    required.some(key => !Object.hasOwn(value, key)) ||
    Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))) throw bad()
}
function uuid(value) {
  if (typeof value !== 'string' || !UUID.test(value)) throw bad()
  return value.toLowerCase()
}
function actorId(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 128) throw fault('ADMIN_REQUIRED', 401)
  return value.trim()
}
export function normalizeKnowledgeWordName(value) {
  if (typeof value !== 'string' || value.length > 400 || /[\p{Cc}\p{Cs}\u202A-\u202E\u2066-\u2069/\\]/u.test(value)) throw bad()
  const name = value.normalize('NFKC').trim().replace(/\s+/gu, ' ')
  if ([...name].length > 200 || /[\p{Cc}\p{Cs}\u202A-\u202E\u2066-\u2069/\\]/u.test(name) ||
      !/[^.\s].*\.docx$/iu.test(name)) throw bad()
  const name_key = name.toLowerCase().normalize('NFKC')
  if ([...name_key].length > 300) throw bad()
  return { name, name_key }
}
function metadata(input) {
  exact(input, ['name', 'size_bytes', 'sha256'])
  if (!Number.isInteger(input.size_bytes) || input.size_bytes < 4 || input.size_bytes > MAX_BYTES ||
    typeof input.sha256 !== 'string' || !HASH.test(input.sha256)) throw bad()
  return { ...normalizeKnowledgeWordName(input.name), size_bytes: input.size_bytes, sha256: input.sha256 }
}
function parsedBatch(input) {
  exact(input, ['batch_id', 'files'])
  const batch_id = uuid(input.batch_id)
  if (!Array.isArray(input.files) || !input.files.length || input.files.length > MAX_BATCH) throw bad()
  const files = input.files.map(metadata)
  if (new Set(files.map(f => f.name_key)).size !== files.length || new Set(files.map(f => f.sha256)).size !== files.length) {
    throw fault('DUPLICATE_FILE', 409)
  }
  return { batch_id, files }
}
function parsedIds(input) {
  exact(input, ['ids'])
  if (!Array.isArray(input.ids) || !input.ids.length || input.ids.length > MAX_BATCH) throw bad()
  const ids = input.ids.map(uuid)
  if (new Set(ids).size !== ids.length) throw bad()
  return ids
}
function parseList(query) {
  exact(query, [], ['page', 'limit'])
  const integer = (value, fallback, max) => {
    if (value === undefined) return fallback
    if (typeof value !== 'string' || !/^[1-9]\d{0,3}$/u.test(value) || Number(value) > max) throw bad()
    return Number(value)
  }
  return { page: integer(query.page, 1, 1000), limit: integer(query.limit, 30, 100) }
}
function publicRow(row, actor) {
  const mine = row.created_by === actor
  return { id: row.id, folder_id: row.folder_id, name: row.name, size_bytes: row.size_bytes,
    status: row.status, created_at: row.created_at, expires_at: row.expires_at, ready_at: row.ready_at,
    can_finalize: mine && row.status === 'pending', ...(mine && row.status === 'pending' ? { batch_id: row.batch_id } : {}) }
}
const keyFor = row => ADMIN_MEDIA_PREFIXES.knowledgeWord + uuid(row.folder_id) + '/' + uuid(row.id) + '.docx'
const disposition = name => "attachment; filename*=UTF-8''" + encodeURIComponent(normalizeKnowledgeWordName(name).name)
  .replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
function safeSignedUrl(raw, config, key, headers, seconds) {
  const url = new URL(raw)
  const signed = (url.searchParams.get('X-Amz-SignedHeaders') || '').split(';')
  if (url.protocol !== 'https:' || url.hostname !== config.accountId + '.r2.cloudflarestorage.com' ||
    url.port || url.username || url.password || url.hash || url.pathname !== '/' + config.bucket + '/' + key ||
    Number(url.searchParams.get('X-Amz-Expires')) !== seconds || !url.searchParams.get('X-Amz-Signature') ||
    headers.some(header => !signed.includes(header))) throw fault('STORAGE_UNAVAILABLE', 503)
  return raw
}
async function readBounded(body, size) {
  if (!body || typeof body[Symbol.asyncIterator] !== 'function' || typeof body.destroy !== 'function') throw fault('STORAGE_UNAVAILABLE', 503)
  let total = 0
  const chunks = []
  const timer = setTimeout(() => body.destroy(new Error('Word read timeout')), 12000)
  try {
    for await (const chunk of body) {
      const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      total += value.length
      if (total > size || total > MAX_BYTES) throw fault('CONTENT_MISMATCH', 422)
      chunks.push(value)
    }
    if (total !== size) throw fault('CONTENT_MISMATCH', 422)
    return Buffer.concat(chunks, total)
  } finally {
    clearTimeout(timer)
    body.destroy()
  }
}

// No object body ever enters the upload API. Direct browser PUT is create-only;
// verification reads at most one document at a time and retains no extracted text.
async function loadDocxExtractor() {
  const [zip, xml] = await Promise.all([import('yauzl'), import('saxes')])
  return createShadowQaDocxExtractor({ yauzl: zip.default || zip, SaxesParser: xml.SaxesParser })
}

export function createShadowKnowledgeWordStorage({
  config = getAdminMediaConfig, send = sendAdminMedia,
  loadSdk = () => import('@aws-sdk/client-s3'),
  loadPresigner = () => import('@aws-sdk/s3-request-presigner'),
  loadExtractor = loadDocxExtractor,
} = {}) {
  async function sign(row, upload, seconds) {
    const c = config(), key = keyFor(row)
    const { S3Client, PutObjectCommand, GetObjectCommand } = await loadSdk()
    const { getSignedUrl } = await loadPresigner()
    const client = new S3Client({
      region: 'auto', endpoint: 'https://' + c.accountId + '.r2.cloudflarestorage.com',
      credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey },
      forcePathStyle: true, maxAttempts: 1, requestChecksumCalculation: 'WHEN_REQUIRED',
    })
    const uploadHeaders = { 'Content-Type': KNOWLEDGE_WORD_MIME, 'If-None-Match': '*', 'Content-Disposition': disposition(row.name) }
    const required = upload ? ['content-type', 'content-length', 'if-none-match', 'content-disposition'] : []
    try {
      const command = upload ? new PutObjectCommand({
        Bucket: c.bucket, Key: key, ContentType: KNOWLEDGE_WORD_MIME,
        ContentLength: row.size_bytes, IfNoneMatch: '*', ContentDisposition: uploadHeaders['Content-Disposition'],
      }) : new GetObjectCommand({ Bucket: c.bucket, Key: key })
      const raw = await getSignedUrl(client, command, { expiresIn: seconds, signableHeaders: new Set(required) })
      const url = safeSignedUrl(raw, c, key, required, seconds)
      return upload ? { upload_url: url, upload_headers: uploadHeaders } : { download_url: url, expires_in: seconds }
    } finally { client.destroy() }
  }
  let extractor
  return Object.freeze({
    checkConfig() { config() },
    signUpload(row, seconds) { return sign(row, true, seconds) },
    signDownload(row) { return sign(row, false, 120) },
    async verify(row) {
      const c = config(), key = keyFor(row)
      const { HeadObjectCommand, GetObjectCommand } = await loadSdk()
      const base = { Bucket: c.bucket, Key: key }
      let head
      try { head = await send(c, new HeadObjectCommand(base)) }
      catch (error) { if (isMissingAdminMediaObject(error)) throw fault('UPLOAD_NOT_FOUND', 409); throw error }
      if (head.ContentLength !== row.size_bytes || head.ContentType !== KNOWLEDGE_WORD_MIME || typeof head.ETag !== 'string' || !head.ETag) throw fault('CONTENT_MISMATCH', 422)
      const object = await send(c, new GetObjectCommand({ ...base, IfMatch: head.ETag }))
      if (object.ContentLength !== row.size_bytes || object.ETag !== head.ETag) {
        object.Body?.destroy?.()
        throw fault('CONTENT_MISMATCH', 422)
      }
      const buffer = await readBounded(object.Body, row.size_bytes)
      if (createHash('sha256').update(buffer).digest('hex') !== row.sha256) throw fault('CONTENT_MISMATCH', 422)
      if (!extractor) extractor = await loadExtractor()
      try { await extractor(buffer) }
      catch (error) {
        if (error?.code === 'SHADOW_AI_QA_WORD_INVALID') throw fault('INVALID_DOCX', 422)
        throw error
      }
    },
    async remove(row) {
      const c = config()
      const { DeleteObjectCommand } = await loadSdk()
      await send(c, new DeleteObjectCommand({ Bucket: c.bucket, Key: keyFor(row) }))
    },
  })
}

export function createShadowKnowledgeWordFiles({ db, storage = createShadowKnowledgeWordStorage(), now = () => new Date(), makeId = randomUUID } = {}) {
  if (typeof db?.from !== 'function' || !['checkConfig', 'signUpload', 'signDownload', 'verify', 'remove'].every(k => typeof storage?.[k] === 'function')) throw new TypeError('Word file dependencies required')
  const table = () => db.from(TABLE)
  async function run(query) {
    let result
    try { result = await query.abortSignal(AbortSignal.timeout(5000)) } catch { throw fault('UNAVAILABLE', 503) }
    if (result?.error?.code === '23505') throw fault('DUPLICATE_FILE', 409)
    if (result?.error?.code === '23503') throw fault('FOLDER_NOT_FOUND', 404)
    if (result?.error || !result || !Object.hasOwn(result, 'data')) throw fault('UNAVAILABLE', 503)
    return result.data
  }
  function bounded(rows, limit) {
    if (!Array.isArray(rows) || rows.length > limit) throw fault('UNAVAILABLE', 503)
    return rows
  }
  const batchRows = async (actor, folder, batch) => bounded(await run(table().select(FIELDS)
    .eq('folder_id', folder).eq('created_by', actor).eq('batch_id', batch).limit(MAX_BATCH + 1)), MAX_BATCH)
  const one = (folder, id) => run(table().select(FIELDS).eq('folder_id', folder).eq('id', id).maybeSingle())
  const matching = async (folder, ids) => {
    const rows = bounded(await run(table().select(FIELDS).eq('folder_id', folder).in('id', ids).limit(MAX_BATCH)), MAX_BATCH)
    if (rows.length !== ids.length) throw fault('NOT_FOUND', 404)
    return ids.map(id => rows.find(row => row.id === id))
  }
  function checkSameBatch(rows, wanted) {
    if (rows.length !== wanted.length || wanted.some(file => !rows.some(row => row.name_key === file.name_key &&
        row.name === file.name && row.sha256 === file.sha256 && row.size_bytes === file.size_bytes))) throw fault('BATCH_CONFLICT', 409)
  }
  async function uploadReply(rows, actor, wanted) {
    checkSameBatch(rows, wanted)
    const result = []
    for (const file of wanted) {
      const row = rows.find(r => r.name_key === file.name_key)
      if (row.status === 'deleting') throw fault('BATCH_CONFLICT', 409)
      const seconds = Math.min(uploadSeconds, Math.floor((Date.parse(row.expires_at) - now().getTime()) / 1000))
      if (row.status === 'pending' && !Number.isFinite(seconds)) throw fault('UNAVAILABLE', 503)
      // A signed URL is optional for an expired reservation. Its already-uploaded
      // object can still be finalized until the owner explicitly removes it.
      const signed = row.status === 'pending' && seconds >= 10 ? await storage.signUpload(row, seconds) : {}
      result.push({ ...publicRow(row, actor), sha256: row.sha256, ...signed })
    }
    return { files: result }
  }
  let activeFinalize = false
  return Object.freeze({
    async list(actor, id, query = {}) {
      actor = actorId(actor); const folder = uuid(id)
      const { page, limit } = parseList(query), start = (page - 1) * limit
      const exists = await run(db.from(FOLDER_TABLE).select('id').eq('id', folder).maybeSingle())
      if (!exists) throw fault('FOLDER_NOT_FOUND', 404)
      const rows = bounded(await run(table().select(LIST_FIELDS).eq('folder_id', folder).order('created_at', { ascending: false })
        .order('id', { ascending: false }).range(start, start + limit)), limit + 1)
      return { files: rows.slice(0, limit).map(row => publicRow(row, actor)), page, limit, has_more: rows.length > limit }
    },
    async prepare(actor, id, input) {
      actor = actorId(actor); const folder = uuid(id), { batch_id, files } = parsedBatch(input)
      let rows = await batchRows(actor, folder, batch_id)
      if (!rows.length) {
        storage.checkConfig()
        const start = now(), created_at = start.toISOString(), expires_at = new Date(start.getTime() + uploadSeconds * 1000).toISOString()
        const pending = files.map((file, index) => ({ ...file, batch_slot: index + 1, id: uuid(makeId()), folder_id: folder, batch_id, created_by: actor, created_at, expires_at, status: 'pending' }))
        try { rows = bounded(await run(table().insert(pending).select(FIELDS)), MAX_BATCH) }
        catch (error) {
          if (error.code !== PREFIX + 'DUPLICATE_FILE') throw error
          rows = await batchRows(actor, folder, batch_id)
          if (!rows.length) throw error
        }
      }
      return uploadReply(rows, actor, files)
    },
    async finalize(actor, id, input) {
      actor = actorId(actor); const folder = uuid(id), ids = parsedIds(input)
      if (activeFinalize) throw fault('BUSY', 429)
      activeFinalize = true
      try {
        const rows = await matching(folder, ids)
        if (rows.some(row => row.created_by !== actor)) throw fault('NOT_FOUND', 404)
        const files = []
        for (const row of rows) {
          try {
            if (row.status === 'deleting') throw fault('CHANGED', 409)
            if (row.status === 'ready') { files.push(publicRow(row, actor)); continue }
            await storage.verify(row)
            const ready = await run(table().update({ status: 'ready', ready_at: now().toISOString() })
              .eq('folder_id', folder).eq('id', row.id).eq('status', 'pending').select(FIELDS).maybeSingle()) || await one(folder, row.id)
            if (ready?.status !== 'ready') throw fault('CHANGED', 409)
            files.push(publicRow(ready, actor))
          } catch (error) { files.push({ id: row.id, status: 'failed', code: knownError(error) ? error.code : PREFIX + 'UNAVAILABLE' }) }
        }
        return { files }
      } finally { activeFinalize = false }
    },
    async download(actor, id, fileId) {
      actorId(actor); const row = await one(uuid(id), uuid(fileId))
      if (!row || row.status !== 'ready') throw fault('NOT_FOUND', 404)
      return storage.signDownload(row)
    },
    async remove(actor, id, input) {
      actorId(actor); const folder = uuid(id), ids = parsedIds(input), rows = await matching(folder, ids)
      const files = []
      for (const row of rows) {
        try {
          // Never free a key while its signed create-only PUT can still be used.
          // Extra grace also allows an in-flight maximum-size upload to finish.
          const expires = Date.parse(row.expires_at)
          if (!Number.isFinite(expires)) throw fault('UNAVAILABLE', 503)
          if (now().getTime() < expires + deleteGraceSeconds * 1000) throw fault('DELETE_WAIT', 409)
          const deleting = row.status === 'deleting' ? row : await run(table().update({ status: 'deleting' })
            .eq('folder_id', folder).eq('id', row.id).eq('status', row.status).select(FIELDS).maybeSingle())
          if (!deleting) throw fault('CHANGED', 409)
          await storage.remove(deleting)
          const deleted = await run(table().delete().eq('folder_id', folder).eq('id', row.id).eq('status', 'deleting').select('id').maybeSingle())
          if (!deleted && await one(folder, row.id)) throw fault('CHANGED', 409)
          files.push({ id: row.id, status: 'deleted' })
        } catch (error) { files.push({ id: row.id, status: 'failed', code: knownError(error) ? error.code : PREFIX + 'UNAVAILABLE' }) }
      }
      return { files }
    },
  })
}

function knownError(error) {
  return /^SHADOW_AI_KNOWLEDGE_WORD_[A-Z0-9_]{1,48}$/u.test(error?.code || '') &&
    Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 600
}
const deny = (res, status, code) => res.status(status).json({ ok: false, code: PREFIX + code })
function noQuery(req, res, next) { return Object.keys(req.query || {}).length ? deny(res, 400, 'INVALID') : next() }
function jsonBody(req, res, next) {
  if (!req.is('application/json')) return deny(res, 415, 'INVALID')
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) return deny(res, 400, 'INVALID')
    if (Buffer.byteLength(JSON.stringify(req.body), 'utf8') > 8192) return deny(res, 413, 'INPUT_LIMIT')
  } catch { return deny(res, 400, 'INVALID') }
  return next()
}

export function registerShadowKnowledgeWordRoutes({ router, rateLimit, ipKeyGenerator, requireAdminPermission, files } = {}) {
  if (!['get', 'post'].every(k => typeof router?.[k] === 'function') || typeof rateLimit !== 'function' ||
      typeof ipKeyGenerator !== 'function' || typeof requireAdminPermission !== 'function' ||
      !['list', 'prepare', 'finalize', 'download', 'remove'].every(k => typeof files?.[k] === 'function')) throw new TypeError('Word file route dependencies required')
  const guard = (limit, keyGenerator) => rateLimit({ windowMs: 60000, limit, keyGenerator, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { ok: false, code: PREFIX + 'RATE_LIMITED' } })
  const edge = guard(40, req => ipKeyGenerator(req.ip))
  const read = guard(20, req => String(req.admin.admin_id))
  const writes = guard(10, req => String(req.admin.admin_id))
  const heavy = guard(3, req => String(req.admin.admin_id))
  const view = requireAdminPermission('system_control.view'), manage = requireAdminPermission('system_control.manage')
  const owner = (req, res, next) => req.admin?.role === 'owner' ? next() : deny(res, 403, 'OWNER_REQUIRED')
  const wrap = fn => async (req, res) => {
    res.set('Cache-Control', 'private, no-store')
    res.set('Vary', 'Authorization')
    try {
      const actor = actorId(req.admin?.admin_id)
      return res.json({ ...await fn(req, actor), ok: true })
    } catch (error) { return res.status(knownError(error) ? error.statusCode : 503).json({ ok: false, code: knownError(error) ? error.code : PREFIX + 'UNAVAILABLE' }) }
  }
  router.get('/folders/:id/files', edge, view, read, wrap((req, actor) => files.list(actor, req.params.id, req.query || {})))
  router.post('/folders/:id/files/prepare', edge, manage, writes, noQuery, jsonBody, wrap((req, actor) => files.prepare(actor, req.params.id, req.body)))
  router.post('/folders/:id/files/finalize', edge, manage, heavy, noQuery, jsonBody, wrap((req, actor) => files.finalize(actor, req.params.id, req.body)))
  router.get('/folders/:id/files/:fileId/download', edge, view, read, noQuery, wrap((req, actor) => files.download(actor, req.params.id, req.params.fileId)))
  router.post('/folders/:id/files/remove', edge, manage, owner, writes, noQuery, jsonBody, wrap((req, actor) => files.remove(actor, req.params.id, req.body)))
  return router
}
