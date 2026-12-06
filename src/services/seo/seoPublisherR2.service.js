import { MANIFEST_KEY, MAX_MANIFEST_BYTES, MAX_SHARD_BYTES, shardKey, contentHash, normalizeShard } from '../../../cloudflare/story-seo/stock.mjs'
const missing=e=>e?.$metadata?.httpStatusCode===404||e?.name==='NoSuchKey'
const conflict=e=>[409,412].includes(e?.$metadata?.httpStatusCode)
const decoder=new TextDecoder('utf-8',{fatal:true})
const encoder=new TextEncoder()
// Existing AWS SDK is injected so the storage contract can be tested offline.
export function createSeoPublisherR2({client,GetObjectCommand,PutObjectCommand,bucket}) {
  if (!client?.send||typeof GetObjectCommand!=='function'||typeof PutObjectCommand!=='function'||typeof bucket!=='string'||!bucket) throw Error('SEO_R2_CONFIGURATION')
  const requestSignal=signal=>AbortSignal.any([signal,AbortSignal.timeout(10_000)])
  async function read(key,max,signal) {
    const abortSignal=requestSignal(signal)
    let obj
    try {obj=await client.send(new GetObjectCommand({Bucket:bucket,Key:key}),{abortSignal})}
    catch(e){if(missing(e))return null;throw e}
    const body=obj.Body
    const stop=()=>body?.destroy?.()
    abortSignal.addEventListener('abort',stop,{once:true})
    try {
      abortSignal.throwIfAborted()
      if (!body?.[Symbol.asyncIterator]||!obj.ETag||!Number.isSafeInteger(obj.ContentLength)||obj.ContentLength<1||obj.ContentLength>max) throw Error('SEO_R2_INVALID_OBJECT')
      const chunks=[];let size=0
      for await(const chunk of body){abortSignal.throwIfAborted();const b=Buffer.from(chunk);size+=b.length;if(size>max||size>obj.ContentLength)throw Error('SEO_R2_OBJECT_SIZE');chunks.push(b)}
      if(size!==obj.ContentLength)throw Error('SEO_R2_OBJECT_SIZE')
      return {bytes:Buffer.concat(chunks,size),etag:obj.ETag}
    } finally {abortSignal.removeEventListener('abort',stop);stop()}
  }
  async function write(key,bytes,etag,signal) {
    try {
      await client.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:bytes,ContentType:'application/json',CacheControl:'private, no-store',...(etag===null?{IfNoneMatch:'*'}:{IfMatch:etag})}),{abortSignal:requestSignal(signal)})
      return true
    } catch(e){if(conflict(e))return false;throw e}
  }
  async function checkedShard(entry,signal){
    const obj=await read(shardKey(entry.prefix,entry.hash),MAX_SHARD_BYTES,signal)
    if(!obj||await contentHash(obj.bytes)!==entry.hash)throw Error('SEO_R2_SHARD_INTEGRITY')
    return normalizeShard(JSON.parse(decoder.decode(obj.bytes)),entry)
  }
  return Object.freeze({
    async readManifest(signal){const obj=await read(MANIFEST_KEY,MAX_MANIFEST_BYTES,signal);return obj?{data:JSON.parse(decoder.decode(obj.bytes)),etag:obj.etag}:null},
    readShard:checkedShard,
    async putShard(entry,bytes,signal){
      if(!(bytes instanceof Uint8Array)||bytes.byteLength>MAX_SHARD_BYTES||await contentHash(bytes)!==entry.hash)throw Error('SEO_R2_SHARD_INTEGRITY')
      normalizeShard(JSON.parse(decoder.decode(bytes)),entry)
      if(!await write(shardKey(entry.prefix,entry.hash),bytes,null,signal))await checkedShard(entry,signal)
    },
    async commitManifest(manifest,etag,signal){
      const bytes=encoder.encode(JSON.stringify(manifest));if(bytes.byteLength>MAX_MANIFEST_BYTES||!(etag===null||typeof etag==='string'&&etag.length>0))throw Error('SEO_R2_MANIFEST_INVALID')
      return write(MANIFEST_KEY,bytes,etag,signal)
    },
  })
}
