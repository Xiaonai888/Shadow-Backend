// Server-only cleanup. Never accept an object key from a request or database response.
export const CLEANUP_LIMIT = 10
export const OBSERVE_LIMIT = 100
export const CLEANUP_INTERVAL_MS = 15 * 60 * 1000
export const CLEANUP_WORK_BUDGET_MS = 4 * 60 * 1000
export const CLEANUP_RPC_TIMEOUT_MS = 15000
export const CLEANUP_DELETE_TIMEOUT_MS = 15000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const cleanupError = code => Object.assign(new Error(code), { code })
export function cleanupId(value) {
  if (typeof value !== 'string' || !UUID.test(value)) throw cleanupError('CR_CLEANUP_INVALID_ID')
  return value.toLowerCase()
}
export function cleanupEnabled(env = process.env) {
  return env.CHARACTER_RELATIONSHIP_COVER_CLEANUP_ENABLED === 'true' &&
    env.CHARACTER_RELATIONSHIP_COVER_ENABLED === 'true' &&
    env.AUTHOR_CHARACTER_PRIVATE_MEDIA_ENABLED === 'true'
}
export function cleanupStorageConfig(env = process.env) {
  const read = key => String(env[key] || '').trim()
  const bucket = read('CHARACTER_MEDIA_R2_BUCKET_NAME'), account = read('R2_ACCOUNT_ID')
  const accessKeyId = read('CHARACTER_MEDIA_R2_ACCESS_KEY_ID'), secretAccessKey = read('CHARACTER_MEDIA_R2_SECRET_ACCESS_KEY')
  if (!cleanupEnabled(env) || !bucket || bucket === read('R2_BUCKET_NAME') || bucket === read('CHARACTER_SEO_R2_BUCKET_NAME') ||
      !/^[a-f0-9]{32}$/i.test(account) || !accessKeyId || !secretAccessKey) throw cleanupError('CR_CLEANUP_STORAGE_REQUIRED')
  return { bucket, account, accessKeyId, secretAccessKey }
}
export function claimedCoverIds(data, lease) {
  if (data?.ok !== true || cleanupId(data.lease_id) !== cleanupId(lease) || !Array.isArray(data.items) || data.items.length > CLEANUP_LIMIT) throw cleanupError('CR_CLEANUP_INVALID_CLAIM')
  const ids = data.items.map(item => cleanupId(item?.cover_id))
  if (new Set(ids).size !== ids.length) throw cleanupError('CR_CLEANUP_DUPLICATE_CLAIM')
  return ids
}
