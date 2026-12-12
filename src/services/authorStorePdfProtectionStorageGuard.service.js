// Ordinary replacement/discard paths may delete ONLY an unreferenced private PDF key.
// This is a pre-delete guard, not a physical-cleanup authorization or a cross-system lock.
// Future cleanup needs separate reviewed coordination and R2 reference checks.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function isAuthorPrivatePdfKey(key) {
  if (typeof key !== 'string' || key.length > 1024 || /[\x00-\x1f\x7f\\]/.test(key)) return false
  const parts = key.split('/')
  return parts.length >= 3 && parts[0] === 'author-private-pdfs' && UUID.test(parts[1]) && parts.slice(2).every(part => part && part !== '.' && part !== '..')
}
export async function assertUnreferencedPrivatePdfKey(db, key) {
  if (!isAuthorPrivatePdfKey(key)) throw Object.assign(new Error('Invalid private PDF storage key'),{code:'PDF_STORAGE_KEY_INVALID',statusCode:400})
  // Indexed lookup: includes active, hidden, protected and expired tombstone rows.
  // No buyer scan, no background request, no private storage key in logs.
  const {data,error}=await db.from('author_store_products').select('id').eq('pdf_storage_key',key).limit(1)
  if (error) throw error
  if (!Array.isArray(data)) throw new Error('Invalid PDF storage reference response')
  if (data.length) throw Object.assign(new Error('Private PDF is still referenced'),{code:'PDF_STORAGE_REFERENCED',statusCode:409})
  return true
}
