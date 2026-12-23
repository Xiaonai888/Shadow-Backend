import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3'
import { supabase } from '../config/supabase.js'
import { MAX_BYTES } from '../../cloudflare/character-seo/static-stock.mjs'
import { initializeSeoIndex, runSeoPublishBatch } from './authorCharacterSeoPublisherPolicy.service.js'

const enabled=()=>process.env.AUTHOR_CHARACTER_SEO_PUBLISHER_ENABLED==='true'
const missing=error=>error?.$metadata?.httpStatusCode===404 || error?.name==='NoSuchKey'
const conflict=error=>[409,412].includes(error?.$metadata?.httpStatusCode)
let store=null, initialized=false, running=false, pending=false, wakeTimer=null, wakeAt=Infinity, recovery=null, channel=null, started=false
function createStore(){
  // Dedicated PRIVATE R2 bucket. Never fall back to the public media bucket.
  const bucket=String(process.env.CHARACTER_SEO_R2_BUCKET_NAME||'').trim()
  const account=String(process.env.R2_ACCOUNT_ID||'').trim()
  const accessKeyId=String(process.env.CHARACTER_SEO_R2_ACCESS_KEY_ID||'').trim()
  const secretAccessKey=String(process.env.CHARACTER_SEO_R2_SECRET_ACCESS_KEY||'').trim()
  if(!bucket||bucket===process.env.R2_BUCKET_NAME||!account||!accessKeyId||!secretAccessKey)throw new Error('SEO_PRIVATE_R2_CONFIGURATION_REQUIRED')
  const client=new S3Client({region:'auto',endpoint:`https://${account}.r2.cloudflarestorage.com`,credentials:{accessKeyId,secretAccessKey},maxAttempts:2})
  return {
    async read(key){
      try{
        const obj=await client.send(new GetObjectCommand({Bucket:bucket,Key:key}),{abortSignal:AbortSignal.timeout(15000)})
        if(!obj.ETag||!obj.Body||!Number.isSafeInteger(obj.ContentLength)||obj.ContentLength<0||obj.ContentLength>MAX_BYTES){obj.Body?.destroy?.();throw new Error('SEO_INVALID_R2_OBJECT')}
        const raw=await obj.Body.transformToString()
        if(Buffer.byteLength(raw)>MAX_BYTES)throw new Error('SEO_STOCK_TOO_LARGE')
        return {data:JSON.parse(raw),etag:obj.ETag}
      }catch(error){if(missing(error))return null;throw error}
    },
    async write(key,data,etag){
      const body=JSON.stringify(data)
      if(Buffer.byteLength(body)>MAX_BYTES)throw new Error('SEO_STOCK_TOO_LARGE')
      try{
        await client.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:body,ContentType:'application/json',CacheControl:'private, no-store',...(etag?{IfMatch:etag}:{IfNoneMatch:'*'})}),{abortSignal:AbortSignal.timeout(15000)})
        return true
      }catch(error){if(conflict(error))return false;throw error}
    }
  }
}
async function rpc(name,args={}){
  const {data,error}=await supabase.rpc(name,args).abortSignal(AbortSignal.timeout(20000))
  if(error)throw error
  return data
}
function schedule(ms=1000){
  if(!started||!enabled())return
  const delay=Math.min(30*60*1000,Math.max(1000,ms)), at=Date.now()+delay
  if(wakeTimer&&wakeAt<=at)return
  clearTimeout(wakeTimer);wakeAt=at
  wakeTimer=setTimeout(()=>{wakeTimer=null;wakeAt=Infinity;void drain()},delay);wakeTimer.unref?.()
}
async function drain(){
  if(!started||!enabled())return
  if(running){pending=true;return}
  running=true
  try{
    store ||= createStore()
    if(!initialized){await initializeSeoIndex(store);initialized=true}
    const result=await runSeoPublishBatch({rpc,store})
    // No full scan. Fetch only the next due time of the bounded queue (<=256 rows).
    const due=await rpc('author_character_seo_next_due_v1')
    if(due!==null){const ms=Date.parse(due);if(!Number.isFinite(ms))throw new Error('SEO_INVALID_DUE_TIME');schedule(ms-Date.now()+1000)}
    if(result.claimed)console.info('[character-seo-publisher]',JSON.stringify(result))
  }catch(error){console.error('[character-seo-publisher]',error?.code||error?.name||'ERROR');schedule(60000)}
  finally{running=false;if(pending){pending=false;schedule()}}
}
export function wakeCharacterSeoPublisher(){schedule()}
export function startCharacterSeoPublisher(){
  if(started||!enabled())return false
  started=true
  // React to committed queue changes, not to every Story/Character request.
  // RLS denies anon/authenticated direct access to this table.
  if(process.env.AUTHOR_CHARACTER_SEO_REALTIME_ENABLED==='true') try{
    channel=supabase.channel('character-seo-dirty-v1').on('postgres_changes',{event:'*',schema:'public',table:'author_character_seo_dirty_shards'},event=>{
      const row=event.new
      // Ignore claim/ack churn. Bigint may arrive as a string or number; due RPC remains authoritative.
      if(row && row.lease_token==null && Number(row.revision)>Number(row.published_revision)){
        const due=Date.parse(row.retry_after)
        schedule(Number.isFinite(due)?due-Date.now()+1000:1000)
      }
    }).subscribe(status=>{
      if(status==='SUBSCRIBED')schedule()
      else if(['CHANNEL_ERROR','TIMED_OUT','CLOSED'].includes(status)){console.warn('[character-seo-realtime]',status);schedule(60000)}
    })
  }catch(error){console.warn('[character-seo-realtime]',error?.name||'ERROR')}
  // Recovery only: two small queue RPCs when idle, no R2 reads/writes after initialization.
  recovery=setInterval(()=>schedule(),30*60*1000);recovery.unref?.();schedule()
  return true
}
export async function stopCharacterSeoPublisher(){
  started=false;clearInterval(recovery);clearTimeout(wakeTimer);recovery=null;wakeTimer=null;wakeAt=Infinity;pending=false
  if(channel){const previous=channel;channel=null;await supabase.removeChannel(previous)}
}
