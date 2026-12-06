import { MAX_AGE_MS, normalizeManifest, siteOrigin } from '../../../cloudflare/story-seo/stock.mjs'
import { collectPublishPages, groupPublishItems, planShard, storedManifest } from './seoPublishPlan.service.js'

// Immutable shards first, then one atomic compare-and-swap of the manifest.
// No fallback to unconditional writes, no automatic retry, no public API.
// A returned ackRevision is safe for journal retention only on published/unchanged.
export function createSeoPublisher({source,store,origin,now=Date.now}={}) {
  const site = siteOrigin(origin)
  if (typeof source?.readPage !== 'function' || ['readManifest','readShard','putShard','commitManifest'].some(k=>typeof store?.[k]!=='function')) throw Error('SEO_PUBLISH_DEPENDENCIES')
  let active = false
  return Object.freeze({ async run(mode) {
    if (!['full','incremental'].includes(mode)) throw Error('SEO_PUBLISH_MODE')
    if (active) return {status:'busy'}
    active = true
    const signal = AbortSignal.timeout(120_000)
    try {
      const start = now()
      const current = await store.readManifest(signal)
      const old = current ? storedManifest(current.data,site,start) : null
      if (current && (typeof current.etag !== 'string' || !current.etag)) throw Error('SEO_PUBLISH_ETAG_REQUIRED')
      if (mode === 'incremental' && (!old || start-old.publishedAt>MAX_AGE_MS)) return {status:'full_required'}
      const from = old?.revision ?? 0
      const {through,items} = await collectPublishPages(source,mode,from,signal)
      if (mode==='incremental' && through===from) return {status:'unchanged',ackRevision:from,written:0}
      const groups = groupPublishItems(mode,items)
      const previous = new Map((old?.shards??[]).map(s=>[s.prefix,s]))
      const next = mode==='full'?new Map():new Map(previous)
      let written=0
      // Sequential to bound simultaneous R2 requests and avoid holding shard bodies.
      for (const [prefix,entries] of groups) {
        signal.throwIfAborted()
        const before=previous.get(prefix)
        const planned=await planShard({mode,prefix,items:entries,oldEntry:before,store,signal})
        if (!planned) {next.delete(prefix);continue}
        next.set(prefix,planned.entry)
        if (before?.hash!==planned.entry.hash) {
          await store.putShard(planned.entry,planned.bytes,signal)
          written++
        }
      }
      const publishedAt=now()
      if (!Number.isSafeInteger(publishedAt)||publishedAt<start||publishedAt<(old?.publishedAt??0)) throw Error('SEO_PUBLISH_CLOCK')
      const manifest=normalizeManifest({version:1,siteOrigin:site,revision:through,publishedAt,shards:[...next.values()]},site,publishedAt)
      if (old && through===from && JSON.stringify(old.shards)!==JSON.stringify(manifest.shards)) throw Error('SEO_PUBLISH_REVISION_CONFLICT')
      signal.throwIfAborted()
      const committed=await store.commitManifest(manifest,current?.etag??null,signal)
      if (committed===false) return {status:'conflict',written}
      if (committed!==true) throw Error('SEO_PUBLISH_COMMIT_UNCONFIRMED')
      return {status:'published',ackRevision:through,written,count:manifest.shards.reduce((sum,s)=>sum+s.count,0)}
    } finally {active=false}
  }})
}
