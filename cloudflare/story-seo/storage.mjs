import { MANIFEST_KEY, MAX_MANIFEST_BYTES, MAX_SHARD_BYTES, CACHE_SECONDS, shardKey, normalizeManifest, normalizeShard, contentHash } from './stock.mjs'

async function decode(bytes, max) {
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > max) throw Error('SEO_STOCK_SIZE')
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
}
async function readObject(bucket, key, max) {
  const object = await bucket.get(key)
  if (!object) throw Error('SEO_STOCK_MISSING')
  if (!Number.isSafeInteger(object.size) || object.size < 1 || object.size > max) throw Error('SEO_STOCK_SIZE')
  const bytes = await object.arrayBuffer()
  if (bytes.byteLength !== object.size) throw Error('SEO_STOCK_SIZE')
  return bytes
}
export async function readManifest(bucket, origin, now) {
  // Always read the mutable pointer from private R2. Never cache it, even for 7 days.
  // R2 operations cost quota; no Render/Supabase calls occur here.
  return normalizeManifest(await decode(await readObject(bucket,MANIFEST_KEY,MAX_MANIFEST_BYTES),MAX_MANIFEST_BYTES),origin,now)
}
export async function readShard(bucket, entry, origin, cache, ctx) {
  const key = shardKey(entry.prefix,entry.hash)
  const cacheKey = new Request(`${origin}/story-preview/__shadow_internal_story_seo/${entry.prefix}/${entry.hash}`)
  const checked = async bytes => {
    if (bytes.byteLength > MAX_SHARD_BYTES || await contentHash(bytes) !== entry.hash) throw Error('SEO_SHARD_INTEGRITY')
    return normalizeShard(await decode(bytes,MAX_SHARD_BYTES),entry)
  }
  if (cache) {
    try {
      const hit = await cache.match(cacheKey)
      if (hit) {
        const length = Number(hit.headers.get('Content-Length'))
        if (Number.isSafeInteger(length) && length > 0 && length <= MAX_SHARD_BYTES) {
          const bytes = await hit.arrayBuffer()
          if (bytes.byteLength === length) return await checked(bytes)
        }
      }
    } catch { /* Cache failure never substitutes stale data. */ }
  }
  const bytes = await readObject(bucket,key,MAX_SHARD_BYTES)
  const rows = await checked(bytes)
  if (cache && typeof ctx?.waitUntil === 'function') {
    try {
      ctx.waitUntil(cache.put(cacheKey,new Response(bytes,{headers:{'Content-Type':'application/json','Content-Length':String(bytes.byteLength),'Cache-Control':`public, max-age=${CACHE_SECONDS}`}})).catch(()=>{}))
    } catch { /* Cache write is optional. */ }
  }
  return rows
}
