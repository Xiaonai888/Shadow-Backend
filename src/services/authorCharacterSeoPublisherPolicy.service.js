import { normalizeStock, normalizeIndex, shardKey, INDEX_KEY, SHARD, UUID, MAX_BYTES } from '../../cloudflare/character-seo/static-stock.mjs'

const revision = value => {
  if (typeof value !== 'string' || !/^[1-9]\d{0,18}$/.test(value)) throw new Error('INVALID_REVISION')
  return BigInt(value)
}
const fail = code => Object.assign(new Error(code), {code})
// The storage adapter must use an atomic conditional write, not HEAD followed by unconditional PUT.
// Existing objects never get deleted: empty shards act as tombstones and preserve the revision fence.
async function publishShard(store, stock) {
  const key = shardKey(stock.shard)
  for (let attempt=0; attempt<4; attempt++) {
    const current = await store.read(key)
    if (current) {
      const old = normalizeStock(current.data, stock.shard)
      if (revision(old.revision) > revision(stock.revision)) return 'superseded'
      if (old.revision === stock.revision) {
        if (JSON.stringify(old.items)!==JSON.stringify(stock.items)) throw fail('SEO_REVISION_CONFLICT')
        return 'unchanged'
      }
    }
    if (await store.write(key, stock, current?.etag ?? null)) return 'published'
  }
  throw fail('SEO_R2_CONFLICT')
}
// Append-only index membership. An empty shard is a valid empty XML sitemap.
// CAS merges concurrent additions; never remove a shard or write on a normal edit.
async function ensureIndex(store, shard = null) {
  for (let attempt=0; attempt<4; attempt++) {
    const current = await store.read(INDEX_KEY)
    const index = current ? normalizeIndex(current.data) : {shards:[]}
    if (current && (!shard || index.shards.includes(shard))) return false
    const next = {shards: [...new Set([...index.shards,...(shard?[shard]:[])])].sort()}
    if (await store.write(INDEX_KEY,next,current?.etag ?? null)) return true
  }
  throw fail('SEO_INDEX_CONFLICT')
}
export const initializeSeoIndex = store => ensureIndex(store)
export function validateJob(job) {
  if (typeof job?.shard !== 'string' || !SHARD.test(job.shard) || typeof job.lease_token!=='string' || !UUID.test(job.lease_token)) throw fail('SEO_INVALID_JOB')
  revision(job.revision)
  return job
}
export async function publishSeoSnapshot(store,job,snapshot) {
  validateJob(job)
  const stock=normalizeStock(snapshot,job.shard)
  if (revision(stock.revision)<revision(job.revision)) throw fail('SEO_SNAPSHOT_OLD')
  if (new TextEncoder().encode(JSON.stringify(stock)).byteLength>MAX_BYTES) throw fail('SEO_STOCK_TOO_LARGE')
  const status=await publishShard(store,stock)
  // Acknowledge only after the sitemap index is available as well.
  // For superseded jobs, the newer shard still exists and membership is safe.
  await ensureIndex(store,stock.shard)
  return {revision:stock.revision,status}
}
export async function runSeoPublishBatch({rpc,store}) {
  const jobs=await rpc('author_character_seo_claim_v1',{p_limit:4})
  if(!Array.isArray(jobs)||jobs.length>4||new Set(jobs.map(j=>j?.shard)).size!==jobs.length) throw fail('SEO_INVALID_CLAIM')
  // Validate all before doing R2 work. Bad jobs expire safely.
  jobs.forEach(validateJob)
  let published=0,failed=0,acknowledged=0
  for(const job of jobs){
    let rev=job.revision,success=false
    try{
      const snapshot=await rpc('author_character_seo_snapshot_v1',{p_shard:job.shard,p_lease:job.lease_token})
      const result=await publishSeoSnapshot(store,job,snapshot)
      rev=result.revision;success=true
      if(result.status==='published')published++
    }catch(error){failed++; console.warn('[character-seo-publish]',job.shard,error?.code||error?.name||'ERROR')}
    try{
      const ok=await rpc('author_character_seo_finish_v1',{p_shard:job.shard,p_lease:job.lease_token,p_revision:rev,p_success:success})
      if(ok!==true)throw fail('SEO_LEASE_LOST')
      if(success)acknowledged++
    }catch(error){if(success)failed++;console.warn('[character-seo-finish]',job.shard,error?.code||error?.name||'ERROR')}
  }
  return {claimed:jobs.length,published,failed,acknowledged}
}
