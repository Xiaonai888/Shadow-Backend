const TABLE = 'shadow_ai_knowledge_folders_v2'
const FIELDS = 'id,name,version,created_at,updated_at'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
const PREFIX = 'SHADOW_AI_KNOWLEDGE_FOLDER_'
const bad = () => fault('INVALID', 400)
function fault(code, statusCode) {
  return Object.assign(new Error(PREFIX + code), { code: PREFIX + code, statusCode })
}
function exact(value, keys, optional = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      keys.some(key => !Object.hasOwn(value, key)) ||
      Object.keys(value).some(key => !keys.includes(key) && !optional.includes(key))) throw bad()
}
function adminId(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 128) throw fault('ADMIN_REQUIRED', 401)
  return value.trim()
}
function folderId(value) {
  if (typeof value !== 'string' || !UUID.test(value)) throw bad()
  return value.toLowerCase()
}
function version(value) {
  if (!Number.isInteger(value) || value < 1 || value >= 2147483646) throw bad()
  return value
}
export function normalizeKnowledgeFolderName(value) {
  if (typeof value !== 'string' || value.length > 400) throw bad()
  const name = value.normalize('NFKC').trim().replace(/\s+/gu, ' ')
  if (!name || [...name].length > 100 || /[\p{Cc}\u202A-\u202E\u2066-\u2069/\\]/u.test(name) ||
      name === '.' || name === '..') throw bad()
  const nameKey = name.toLowerCase().normalize('NFKC')
  if ([...nameKey].length > 200) throw bad()
  return { name, name_key: nameKey }
}
function parseList(query) {
  exact(query, [], ['page', 'limit'])
  function integer(value, fallback, max) {
    if (value === undefined) return fallback
    if (typeof value !== 'string' || !/^[1-9]\d{0,4}$/u.test(value)) throw bad()
    const number = Number(value)
    if (number > max) throw bad()
    return number
  }
  const page = integer(query.page, 1, 1000), limit = integer(query.limit, 30, 100)
  return { page, limit, start: (page - 1) * limit }
}

export function createShadowKnowledgeFolders({ db, now = () => new Date() } = {}) {
  if (typeof db?.from !== 'function') throw new TypeError('Knowledge folder database required')
  function table() { return db.from(TABLE) }
  async function execute(query) {
    let result
    try { result = await query.abortSignal(AbortSignal.timeout(5000)) }
    catch { throw fault('UNAVAILABLE', 503) }
    if (result?.error) {
      if (result.error.code === '23505') throw fault('DUPLICATE_NAME', 409)
      if (result.error.code === '23503') throw fault('NOT_EMPTY', 409)
      throw fault('UNAVAILABLE', 503)
    }
    if (!result || !Object.hasOwn(result, 'data')) throw fault('UNAVAILABLE', 503)
    return result.data
  }
  return Object.freeze({
    async list(actor, query = {}) {
      adminId(actor)
      const { page, limit, start } = parseList(query)
      const rows = await execute(table().select(FIELDS).order('name_key', { ascending: true }).range(start, start + limit))
      if (!Array.isArray(rows) || rows.length > limit + 1) throw fault('UNAVAILABLE', 503)
      return { folders: rows.slice(0, limit), page, limit, has_more: rows.length > limit }
    },
    async read(actor, id) {
      adminId(actor)
      const row = await execute(table().select(FIELDS).eq('id', folderId(id)).maybeSingle())
      if (!row) throw fault('NOT_FOUND', 404)
      return { folder: row }
    },
    async create(actor, input) {
      actor = adminId(actor)
      exact(input, ['name'])
      const normalized = normalizeKnowledgeFolderName(input.name)
      const row = await execute(table().insert({ ...normalized, created_by: actor, updated_by: actor }).select(FIELDS).single())
      if (!row) throw fault('UNAVAILABLE', 503)
      return { folder: row }
    },
    async rename(actor, id, input) {
      actor = adminId(actor)
      exact(input, ['name', 'expected_version'])
      const folder = folderId(id), expected = version(input.expected_version)
      const normalized = normalizeKnowledgeFolderName(input.name)
      const row = await execute(table().update({ ...normalized, version: expected + 1, updated_by: actor, updated_at: now().toISOString() })
        .eq('id', folder).eq('version', expected).select(FIELDS).maybeSingle())
      if (!row) throw fault('CHANGED_OR_MISSING', 409)
      return { folder: row }
    },
    async remove(actor, id, input) {
      adminId(actor)
      exact(input, ['expected_version'])
      const folder = folderId(id), expected = version(input.expected_version)
      const row = await execute(table().delete().eq('id', folder).eq('version', expected).select('id').maybeSingle())
      if (!row) throw fault('CHANGED_OR_MISSING', 409)
      return { id: row.id, deleted: true }
    },
  })
}
