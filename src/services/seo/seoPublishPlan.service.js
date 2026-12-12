import { MAX_RECORDS, MAX_SHARD_ROWS, MAX_SHARD_BYTES, MAX_AGE_MS, normalizeManifest, normalizeShard, normalizeStoryPreview, contentHash } from '../../../cloudflare/story-seo/stock.mjs'
import { validateSeoSourcePage } from './seoSourcePage.service.js'

// This is a private maintenance job, never a handler for a reader request.
// Bound the collected JSON and number of pages even when the source is misconfigured.
const MAX_INPUT_BYTES = 24 * 1024 * 1024
const LIMIT = 500
const MAX_PAGES = Math.ceil(MAX_RECORDS / LIMIT) + 1
const encoder = new TextEncoder()
export function storedManifest(raw, origin, now) {
  // An expired manifest may be read to recover its revision, not to serve it.
  // The edge continues to reject expired manifests. Only full sync can renew one.
  if (!Number.isSafeInteger(raw?.publishedAt) || raw.publishedAt > now + 60_000) throw Error('SEO_MANIFEST_TIME')
  return normalizeManifest(raw, origin, Math.min(now, raw.publishedAt + MAX_AGE_MS))
}
export async function collectPublishPages(source, mode, from, signal) {
  let through = null, cursor = null, bytes = 0, last = from
  const items = []
  for (let n = 0; n < MAX_PAGES; n++) {
    signal.throwIfAborted()
    const req = {mode,from,through,cursor,limit:LIMIT}
    const page = validateSeoSourcePage(req, await source.readPage(req))
    signal.throwIfAborted()
    through = page.through
    for (const item of page.items) {
      if (mode === 'incremental' && item.revision !== ++last) throw Error('SEO_PUBLISH_HISTORY_GAP')
      bytes += encoder.encode(JSON.stringify(item)).byteLength
      if (bytes > MAX_INPUT_BYTES || items.length >= MAX_RECORDS) throw Error('SEO_PUBLISH_INPUT_CAPACITY')
      items.push(item)
    }
    if (page.complete) {
      if (mode === 'incremental' && last !== through) throw Error('SEO_PUBLISH_HISTORY_GAP')
      return {through,items}
    }
    cursor = page.nextCursor
  }
  throw Error('SEO_PUBLISH_PAGE_CAPACITY')
}
// Explicit public allowlist. An upsert replaces the entire projection, including removal
// of previously published optional fields. Never merge with the previous preview.
const minimal = row => ({id:row.id,title:row.title,language:row.language,...(Object.hasOwn(row,'preview')?{preview:normalizeStoryPreview(row.preview)}:{})})
export function groupPublishItems(mode, items) {
  const groups = new Map()
  for (const item of items) {
    const prefix = item.id.slice(0,2)
    if (!groups.has(prefix)) groups.set(prefix,[])
    groups.get(prefix).push(item)
  }
  return groups
}
export async function planShard({mode,prefix,items,oldEntry,store,signal}) {
  const rows = new Map()
  if (mode === 'incremental' && oldEntry) {
    const old = await store.readShard(oldEntry,signal)
    for (const row of normalizeShard(old,oldEntry)) rows.set(row.id,row)
  }
  for (const item of items) {
    if (mode === 'full') rows.set(item.id,minimal(item))
    else if (item.kind === 'remove') rows.delete(item.id)
    else rows.set(item.id,minimal(item.record))
  }
  if (!rows.size) return null
  if (rows.size > MAX_SHARD_ROWS) throw Error('SEO_PUBLISH_SHARD_CAPACITY')
  const sorted = [...rows.values()].sort((a,b)=>a.id.localeCompare(b.id))
  const entry = {prefix,count:sorted.length,hash:'0'.repeat(64)}
  normalizeShard(sorted,entry)
  const bytes = encoder.encode(JSON.stringify(sorted))
  if (bytes.byteLength > MAX_SHARD_BYTES) throw Error('SEO_PUBLISH_SHARD_CAPACITY')
  entry.hash = await contentHash(bytes)
  return {entry,bytes}
}
