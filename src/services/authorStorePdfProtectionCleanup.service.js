// Read-only, manual inspection. Do NOT schedule or delete R2 objects from this module.
// A candidate is not a deletion authorization. Other R2 references and races must
// be checked by the future finalizer immediately before any physical deletion.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function isUuid(v) { return typeof v === 'string' && UUID.test(v) }
function parseCursor(cursor) {
  if (cursor == null) return null
  if (!isUuid(cursor.id) || typeof cursor.protection_expires_at !== 'string' || !Number.isFinite(Date.parse(cursor.protection_expires_at))) throw new Error('Invalid PDF cleanup cursor')
  return { id: cursor.id, protection_expires_at: cursor.protection_expires_at }
}
export function classifyExpiredPdfCandidate(row, now = Date.now()) {
  if (!isUuid(row?.id) || !isUuid(row?.author_page_id)) return 'INVALID_RECORD'
  const expiry = Date.parse(row.protection_expires_at || '')
  if (!Number.isFinite(expiry) || expiry > now) return 'NOT_EXPIRED'
  if (row.shared_product_reference !== false) return 'SHARED_OR_UNKNOWN_REFERENCE'
  if (row.pdf_is_private !== true) return 'LEGACY_OR_NON_PRIVATE_PDF'
  const key = row.pdf_storage_key
  const prefix = `author-private-pdfs/${row.author_page_id}/`
  if (typeof key !== 'string' || !key.startsWith(prefix) || key.length <= prefix.length || /[\x00-\x1f\x7f\\]/.test(key) || key.split('/').some(s=>s==='..'||s==='.'||!s)) return 'INVALID_STORAGE_KEY'
  return 'NEEDS_FINAL_STORAGE_AUDIT'
}
export async function inspectExpiredPdfPage(db, { cursor = null, limit = 20, now = Date.now } = {}) {
  const after = parseCursor(cursor)
  const pageSize = Math.max(1, Math.min(20, Math.floor(Number(limit) || 20)))
  const { data, error } = await db.rpc('inspect_expired_author_store_pdfs_v1', {
    p_limit: pageSize, p_after_expires_at: after?.protection_expires_at ?? null, p_after_id: after?.id ?? null,
  })
  if (error) throw error
  const body = Array.isArray(data) ? data[0] : data
  if (body?.ok !== true || !Array.isArray(body.candidates) || body.candidates.length > pageSize || typeof body.has_more !== 'boolean' || (body.has_more && !body.next_cursor)) throw new Error('Invalid PDF cleanup inspection result')
  // Deliberately omit private R2 keys from results/logs.
  const at = now()
  return { dry_run: true, candidates: body.candidates.map(row=>({ id: row.id, protection_expires_at: row.protection_expires_at, reason: classifyExpiredPdfCandidate(row, at) })), has_more: body.has_more, next_cursor: body.has_more ? parseCursor(body.next_cursor) : null }
}
