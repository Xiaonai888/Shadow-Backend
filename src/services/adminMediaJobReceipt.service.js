// Internal worker adapter. Never accept arbitrary paths from a browser.
import { HeadObjectCommand, GetObjectCommand, CopyObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'
import { getAdminMediaConfig, sendAdminMedia, ADMIN_MEDIA_PREFIXES } from './adminMediaStorage.service.js'
import { matchesPayoutReceiptHeader, isDirectPayoutReceiptPath, verifySavedPayoutReceipt } from './adminStoryPayoutReceiptDirect.service.js'
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const TYPES=Object.freeze({'image/jpeg':'jpg','image/png':'png','image/webp':'webp'})
const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode})
const encode=v=>encodeURIComponent(String(v)).replace(/[!'()*]/g,c=>`%${c.charCodeAt(0).toString(16).toUpperCase()}`)
function checkJob(job) {
  if(job?.job_type!=='story_payout_receipt'||!UUID.test(job.target_id||'')||!UUID.test(job.id||'')||!UUID.test(job.lease_id||'')||job.status!=='processing') throw fail(400,'Invalid claimed media job')
}
function checkTemp(job) {
  checkJob(job)
  if(!Object.hasOwn(TYPES,job.mime_type)||!Number.isInteger(job.file_size)||job.file_size<100||job.file_size>2097152)throw fail(400,'Invalid receipt type or size')
  const prefix=`${ADMIN_MEDIA_PREFIXES.storyPayoutTemp}${job.target_id}/`
  const key=String(job.temp_key||'')
  if(!key.startsWith(prefix)||!key.endsWith(`.${TYPES[job.mime_type]}`)||!UUID.test(key.slice(prefix.length,-TYPES[job.mime_type].length-1)))throw fail(400,'Invalid receipt temporary key')
  return key
}
export async function prepareAdminMediaJobReceipt(job) {
  checkJob(job)
  // Only historical/already-saved receipts require an independent verification.
  if(job.receipt_path){
    if(!isDirectPayoutReceiptPath(job.target_id,job.receipt_path))throw fail(400,'Invalid saved receipt path')
    await verifySavedPayoutReceipt(job.target_id,job.receipt_path)
    return job.receipt_path
  }
  const key=checkTemp(job), c=getAdminMediaConfig(), Bucket=c.bucket
  const head=await sendAdminMedia(c,new HeadObjectCommand({Bucket,Key:key}))
  if(!head.ETag||head.ContentType!==job.mime_type||Number(head.ContentLength)!==job.file_size)throw fail(400,'Receipt does not match claimed upload')
  const object=await sendAdminMedia(c,new GetObjectCommand({Bucket,Key:key,Range:'bytes=0-31',IfMatch:head.ETag}))
  if(Number(object.ContentLength)!==32||object.ETag!==head.ETag||!object.Body){object.Body?.destroy?.();throw fail(400,'Receipt could not be verified')}
  if(!matchesPayoutReceiptHeader(await object.Body.transformToByteArray(),job.mime_type,job.file_size))throw fail(415,'Receipt header is invalid')
  // A new lease gets a unique immutable destination; a stale worker cannot
  // overwrite another worker's verified receipt. Conditional copy binds the
  // bytes to the source ETag that was just checked. No repeat GET after copy.
  const path=`${ADMIN_MEDIA_PREFIXES.storyPayout}${job.target_id}/r2-${job.lease_id}.${TYPES[job.mime_type]}`
  await sendAdminMedia(c,new CopyObjectCommand({Bucket,Key:path,CopySource:[Bucket,...key.split('/')].map(encode).join('/'),CopySourceIfMatch:head.ETag,MetadataDirective:'REPLACE',ContentType:job.mime_type,CacheControl:'private, no-store',ContentDisposition:'inline',Metadata:{payout_id:job.target_id}}))
  return path
}
export async function cleanupAdminMediaJobReceipt(job) {
  if(!job.temp_key)return
  const key=checkTemp(job), c=getAdminMediaConfig()
  await sendAdminMedia(c,new DeleteObjectCommand({Bucket:c.bucket,Key:key}))
}
