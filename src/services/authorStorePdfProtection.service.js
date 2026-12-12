// Shared server-side PDF protection primitives. Dependency-injected DB for tests.
// Integrate with authenticated controllers only; never expose storage keys to Web.
export const PDF_PROTECTION_DAYS = 90
export const PDF_PAGE_LIMIT = 20
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function id(value) {
  const result = String(value || '').trim()
  if (!UUID.test(result)) throw Object.assign(new Error('Invalid PDF identifier'), { statusCode: 400 })
  return result
}
function unwrap(data) {
  const value = Array.isArray(data) ? data[0] : data
  if (!value || typeof value !== 'object' || typeof value.ok !== 'boolean') throw new Error('Invalid PDF protection RPC response')
  return value
}
async function rpc(db, name, args) {
  const { data, error } = await db.rpc(name, args)
  if (error) throw error
  return unwrap(data)
}
export function pdfProtectionState(product, now = Date.now()) {
  if (!product?.pdf_removed_at) return 'active'
  const end = Date.parse(product.protection_expires_at || '')
  return Number.isFinite(end) && now < end ? 'protected' : 'expired'
}
export async function retireAuthorStorePdf(db, { productId, authorPageId, userId }) {
  return rpc(db, 'retire_author_store_pdf_v1', {
    p_product_id: id(productId), p_author_page_id: id(authorPageId), p_user_id: id(userId),
  })
}
export async function verifyPurchasedPdf(db, { buyerId, productId, now = Date.now }) {
  const result = await rpc(db, 'get_author_store_pdf_access_v1', {
    p_buyer_id: id(buyerId), p_product_id: id(productId),
  })
  if (!result.ok) {
    if (result.code === 'PDF_PROTECTION_EXPIRED') return { status: 410, code: result.code, message: 'PDF purchase protection has expired' }
    return { status: 403, code: 'PDF_ACCESS_DENIED', message: 'Confirmed paid purchase required' }
  }
  if (!result.purchase || !result.product || result.product.product_type !== 'pdf' ||
      String(result.product.id) !== String(productId) || String(result.purchase.product_id) !== String(productId)) {
    throw new Error('Invalid purchased PDF access result')
  }
  if (pdfProtectionState(result.product, now()) === 'expired') return { status: 410, code: 'PDF_PROTECTION_EXPIRED', message: 'PDF purchase protection has expired' }
  return { purchase: result.purchase, product: result.product }
}
export function parsePurchasedPdfCursor(cursor) {
  if (!cursor) return null
  let value
  try { value = typeof cursor === 'string' ? JSON.parse(cursor) : cursor } catch { throw Object.assign(new Error('Invalid PDF cursor'), { statusCode: 400 }) }
  if (!value || typeof value.created_at !== 'string' || !Number.isFinite(Date.parse(value.created_at))) throw Object.assign(new Error('Invalid PDF cursor'), { statusCode: 400 })
  return { created_at: value.created_at, id: id(value.id) }
}
export async function loadPurchasedPdfPage(db, { buyerId, limit = PDF_PAGE_LIMIT, cursor = null }) {
  const before = parsePurchasedPdfCursor(cursor)
  const size = Math.max(1, Math.min(PDF_PAGE_LIMIT, Math.floor(Number(limit) || PDF_PAGE_LIMIT)))
  const result = await rpc(db, 'get_author_store_purchased_pdfs_v1', {
    p_buyer_id: id(buyerId), p_limit: size,
    p_before_created_at: before?.created_at ?? null, p_before_id: before?.id ?? null,
  })
  if (!result.ok || !Array.isArray(result.downloads) || result.downloads.length > size ||
      typeof result.has_more !== 'boolean' || (result.has_more && !result.next_cursor)) throw new Error('Invalid purchased PDF page')
  return { ok: true, downloads: result.downloads, has_more: result.has_more,
    next_cursor: result.has_more ? parsePurchasedPdfCursor(result.next_cursor) : null }
}
