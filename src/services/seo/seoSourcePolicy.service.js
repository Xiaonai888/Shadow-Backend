// Private scheduled SEO source contract; no HTTP routes or database work on import.
// Legacy title-only RPC rows remain valid. Optional preview is a trusted SQL projection.
import { normalizeStoryPreview } from '../../../cloudflare/story-seo/stock.mjs'
export const SEO_SOURCE_LIMIT = 500
export const SEO_SOURCE_RPC = 'shadow_seo_catalog_page_v1'
export const SEO_SOURCE_TIMEOUT_MS = 10_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u
const LANGUAGES = new Set(['km', 'en', 'zh', 'ko', 'ja'])

export function sourceError(code = 'SEO_SOURCE_INVALID') {
  return Object.assign(new Error(code), { code })
}
export function validSeoSourceId(value) {
  return typeof value === 'string' && UUID.test(value)
}
export function validSeoSourceRevision(value) {
  return Number.isSafeInteger(value) && value >= 0
}
export function exactFields(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}
export function validateSeoSourceRecord(row) {
  const extended = !!row && Object.hasOwn(row,'preview')
  if (!exactFields(row, extended ? ['id','title','language','eligible','preview'] : ['id','title','language','eligible']) ||
      row.eligible !== true || !validSeoSourceId(row.id) ||
      typeof row.title !== 'string' || CONTROL.test(row.title) ||
      !row.title.trim() || [...row.title.trim()].length > 500 ||
      !LANGUAGES.has(row.language)) throw sourceError('SEO_SOURCE_RECORD_INVALID')
  let preview
  if (extended) {
    try { preview = normalizeStoryPreview(row.preview) }
    catch { throw sourceError('SEO_SOURCE_RECORD_INVALID') }
  }
  return Object.freeze({ id: row.id, title: row.title.trim(), language: row.language, eligible: true, ...(extended ? {preview} : {}) })
}
export function parseRevisionCursor(cursor) {
  if (typeof cursor !== 'string' || !/^(0|[1-9][0-9]{0,15})$/.test(cursor)) return null
  const rev = Number(cursor)
  return validSeoSourceRevision(rev) && String(rev) === cursor ? rev : null
}
export function validateSeoSourceRequest(input) {
  if (!exactFields(input, ['mode', 'from', 'through', 'cursor', 'limit'])) throw sourceError('SEO_SOURCE_REQUEST_INVALID')
  const { mode, from, through, cursor, limit } = input
  if (!['full', 'incremental'].includes(mode) || !validSeoSourceRevision(from) ||
      (through !== null && (!validSeoSourceRevision(through) || through < from)) ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > SEO_SOURCE_LIMIT ||
      ((cursor === null) !== (through === null))) throw sourceError('SEO_SOURCE_REQUEST_INVALID')
  if (cursor !== null) {
    if (mode === 'full' && !validSeoSourceId(cursor)) throw sourceError('SEO_SOURCE_CURSOR_INVALID')
    if (mode === 'incremental') {
      const revision = parseRevisionCursor(cursor)
      if (revision === null || revision <= from || revision >= through) throw sourceError('SEO_SOURCE_CURSOR_INVALID')
    }
  }
  return Object.freeze({ mode, from, through, cursor, limit })
}
