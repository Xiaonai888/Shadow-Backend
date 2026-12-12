// Private R2 stock contract. Legacy title-only records remain valid.
// The publisher writes immutable hash-addressed shards before committing current.json.
export const STOCK_ROOT = 'story-seo/v1/'
export const MANIFEST_KEY = `${STOCK_ROOT}current.json`
export const MAX_MANIFEST_BYTES = 32768
export const MAX_SHARD_BYTES = 16 * 1024 * 1024
export const MAX_SHARD_ROWS = 10000
export const MAX_RECORDS = 100000
export const CACHE_SECONDS = 7 * 86400
export const MAX_AGE_MS = 35 * 86400000
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const PREFIX = /^[0-9a-f]{2}$/
const HASH = /^[a-f0-9]{64}$/
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u
const LANGUAGES = new Set(['km','en','zh','ko','ja'])
const TYPES = new Set(['novel','manga','chat_story'])
const exact = (obj, keys) => !!obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj,k))

// Trusted scheduled SQL projection only. Never accept a raw story or member API payload.
// Cover candidates are restricted to the existing public story-covers namespace.
// The edge additionally requires an exact configured public media origin.
// Optional fields are omitted, not null. Reject unknown keys rather than leaking them.
export function normalizeStoryPreview(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('SEO_PREVIEW_INVALID')
  const keys = Object.keys(value)
  if (!keys.length || keys.some(k => !['author','type','genre','summary','cover'].includes(k))) throw Error('SEO_PREVIEW_INVALID')
  const out = {}
  for (const [key,max] of [['author',100],['genre',100],['summary',200]]) {
    if (!Object.hasOwn(value,key)) continue
    const v = value[key]
    if (typeof v !== 'string' || !v || v !== v.trim() || CONTROL.test(v) || [...v].length > max) throw Error('SEO_PREVIEW_TEXT_INVALID')
    out[key] = v
  }
  if (Object.hasOwn(value,'type')) {
    if (!TYPES.has(value.type)) throw Error('SEO_PREVIEW_TYPE_INVALID')
    out.type = value.type
  }
  if (Object.hasOwn(value,'cover')) {
    const cover = normalizeCoverCandidate(value.cover)
    if (!cover) throw Error('SEO_PREVIEW_COVER_INVALID')
    out.cover = cover
  }
  return Object.freeze(out)
}
// No credentials, tokens, URL parameters, encoded paths, private folders or redirects.
export function normalizeCoverCandidate(value) {
  if (typeof value !== 'string' || value.length > 600 || !/^https:\/\/[a-z0-9.-]+\/story-covers\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_-]{1,200}\.(?:webp|png|jpe?g)$/i.test(value)) return null
  try {
    const u = new URL(value)
    if (u.href !== value || u.port || u.username || u.password || u.search || u.hash || !u.hostname.includes('.')) return null
    return u.href
  } catch { return null }
}
export function publicCoverOrigin(value) {
  try {
    const u = new URL(value)
    if (u.protocol !== 'https:' || u.port || u.username || u.password || u.search || u.hash || u.pathname !== '/' || !u.hostname.includes('.') || u.hostname.endsWith('.r2.dev') || u.hostname.endsWith('.r2.cloudflarestorage.com')) return null
    return u.origin
  } catch { return null }
}
export function publicStoryCover(row, allowedOrigin) {
  const base = publicCoverOrigin(allowedOrigin)
  const cover = normalizeCoverCandidate(row?.preview?.cover)
  return base && cover && new URL(cover).origin === base ? cover : null
}
export function siteOrigin(value) {
  if (typeof value !== 'string' || value.length > 256) throw Error('SEO_SITE_INVALID')
  const u = new URL(value)
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.pathname !== '/' || u.search || u.hash || !u.hostname.includes('.')) throw Error('SEO_SITE_INVALID')
  return u.origin
}
export function shardKey(prefix, hash) {
  if (!PREFIX.test(prefix) || !HASH.test(hash)) throw Error('SEO_SHARD_KEY_INVALID')
  return `${STOCK_ROOT}shards/${prefix}/${hash}.json`
}
export function normalizeManifest(value, origin, now = Date.now()) {
  if (!exact(value,['version','siteOrigin','revision','publishedAt','shards']) || value.version !== 1 || value.siteOrigin !== origin || !Number.isSafeInteger(value.revision) || value.revision < 0 || !Number.isSafeInteger(now) || !Number.isSafeInteger(value.publishedAt) || value.publishedAt < 0 || value.publishedAt > now + 60000 || now - value.publishedAt > MAX_AGE_MS || !Array.isArray(value.shards) || value.shards.length > 256) throw Error('SEO_MANIFEST_INVALID_OR_EXPIRED')
  const seen = new Set(); let count = 0
  const shards = value.shards.map(row => {
    if (!exact(row,['prefix','hash','count']) || typeof row.prefix !== 'string' || !PREFIX.test(row.prefix) || typeof row.hash !== 'string' || !HASH.test(row.hash) || !Number.isSafeInteger(row.count) || row.count < 1 || row.count > MAX_SHARD_ROWS || seen.has(row.prefix)) throw Error('SEO_MANIFEST_SHARD_INVALID')
    seen.add(row.prefix); count += row.count
    if (count > MAX_RECORDS) throw Error('SEO_MANIFEST_CAPACITY')
    return Object.freeze({prefix:row.prefix,hash:row.hash,count:row.count})
  }).sort((a,b)=>a.prefix.localeCompare(b.prefix))
  return Object.freeze({version:1,siteOrigin:origin,revision:value.revision,publishedAt:value.publishedAt,shards:Object.freeze(shards)})
}
export function normalizeShard(value, entry) {
  if (!Array.isArray(value) || value.length !== entry.count || value.length > MAX_SHARD_ROWS) throw Error('SEO_SHARD_INVALID')
  const seen = new Set()
  return value.map(row => {
    const extended = !!row && Object.hasOwn(row,'preview')
    if (!exact(row,extended?['id','title','language','preview']:['id','title','language']) || typeof row.id !== 'string' || !UUID.test(row.id) || !row.id.startsWith(entry.prefix) || seen.has(row.id) || typeof row.title !== 'string' || row.title !== row.title.trim() || !row.title || CONTROL.test(row.title) || [...row.title].length > 500 || !LANGUAGES.has(row.language)) throw Error('SEO_RECORD_INVALID')
    seen.add(row.id)
    return Object.freeze({id:row.id,title:row.title,language:row.language,...(extended?{preview:normalizeStoryPreview(row.preview)}:{})})
  }).sort((a,b)=>a.id.localeCompare(b.id))
}
export async function contentHash(bytes) {
  const digest = await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')
}
