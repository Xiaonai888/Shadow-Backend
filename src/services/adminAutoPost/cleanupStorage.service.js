import { S3Client,ListObjectsV2Command,DeleteObjectCommand } from '@aws-sdk/client-s3'
import { createAdminAutoPostCleanup,CLEANUP_PREFIX,CLEANUP_PAGE_SIZE,isAutoPostCleanupKey } from './cleanup.service.js'
// Factory only. Later runtime integration must opt in after SQL and lifecycle verification.
// Uses existing R2 credentials and service_role RPC. Never expose deletion over a public route.
export function createAdminAutoPostCleanupStorage({db,env=process.env,enabled=()=>false,clientFactory=options=>new S3Client(options),onError=()=>{}}={}){
 if(!db?.rpc||typeof clientFactory!=='function')throw new TypeError('AAP_CLEANUP_STORAGE_DEPENDENCIES')
 let client
 function config(){
  const account=String(env.R2_ACCOUNT_ID||'').trim(),bucket=String(env.R2_BUCKET_NAME||'').trim(),accessKeyId=String(env.R2_ACCESS_KEY_ID||'').trim(),secretAccessKey=String(env.R2_SECRET_ACCESS_KEY||'').trim()
  if(!/^[a-f0-9]{32}$/i.test(account)||!bucket||!accessKeyId||!secretAccessKey)throw Error('AAP_CLEANUP_R2_UNAVAILABLE')
  client ||= clientFactory({region:'auto',endpoint:`https://${account}.r2.cloudflarestorage.com`,credentials:{accessKeyId,secretAccessKey},maxAttempts:2})
  return {bucket,client}
 }
 async function list({prefix,cursor,limit}){
  if(prefix!==CLEANUP_PREFIX||limit!==CLEANUP_PAGE_SIZE)throw Error('AAP_CLEANUP_SCOPE_INVALID')
  const {bucket,client}=config()
  const result=await client.send(new ListObjectsV2Command({Bucket:bucket,Prefix:prefix,MaxKeys:limit,...(cursor?{ContinuationToken:cursor}:{})}),{abortSignal:AbortSignal.timeout(10000)})
  if(result?.IsTruncated!==true&&result?.IsTruncated!==false)throw Error('AAP_CLEANUP_LIST_INVALID')
  if(result.IsTruncated&&(typeof result.NextContinuationToken!=='string'||!result.NextContinuationToken))throw Error('AAP_CLEANUP_LIST_INVALID')
  return {items:(result.Contents||[]).map(o=>({key:o.Key,lastModified:o.LastModified})),nextCursor:result.IsTruncated?result.NextContinuationToken:null}
 }
 async function unreferenced(keys){
  if(!Array.isArray(keys)||keys.length>CLEANUP_PAGE_SIZE||keys.some(k=>!isAutoPostCleanupKey(k)))throw Error('AAP_CLEANUP_SCOPE_INVALID')
  const {data,error}=await db.rpc('shadow_aap_unreferenced_media_v1',{p_keys:keys})
  if(error)throw Error('AAP_CLEANUP_DATABASE_UNAVAILABLE')
  return data
 }
 async function remove(key){
  if(!isAutoPostCleanupKey(key)||enabled()!==true)throw Error('AAP_CLEANUP_SCOPE_INVALID')
  const {bucket,client}=config()
  await client.send(new DeleteObjectCommand({Bucket:bucket,Key:key}),{abortSignal:AbortSignal.timeout(10000)})
 }
 return createAdminAutoPostCleanup({list,unreferenced,remove,enabled,onError})
}
