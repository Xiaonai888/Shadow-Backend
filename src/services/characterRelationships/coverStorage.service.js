import { S3Client, PutObjectCommand, HeadObjectCommand, GetObjectCommand, CopyObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { COVER_MAX_BYTES, COVER_UPLOAD_SECONDS, coverError, coverTempKey, coverFinalKey, validCoverHeader } from './coverPolicy.js'
let cached
export const relationshipCoverEnabled=()=>process.env.CHARACTER_RELATIONSHIP_COVER_ENABLED==='true'
function privateStorage(){
  if(!relationshipCoverEnabled()||process.env.AUTHOR_CHARACTER_PRIVATE_MEDIA_ENABLED!=='true')throw coverError('CR_COVER_DISABLED',503)
  const bucket=String(process.env.CHARACTER_MEDIA_R2_BUCKET_NAME||'').trim(),account=String(process.env.R2_ACCOUNT_ID||'').trim()
  const accessKeyId=String(process.env.CHARACTER_MEDIA_R2_ACCESS_KEY_ID||'').trim(),secretAccessKey=String(process.env.CHARACTER_MEDIA_R2_SECRET_ACCESS_KEY||'').trim()
  if(!bucket||bucket===process.env.R2_BUCKET_NAME||bucket===process.env.CHARACTER_SEO_R2_BUCKET_NAME||!account||!accessKeyId||!secretAccessKey)throw coverError('CR_COVER_PRIVATE_STORAGE_REQUIRED',503)
  if(!cached)cached={bucket,client:new S3Client({region:'auto',forcePathStyle:true,endpoint:`https://${account}.r2.cloudflarestorage.com`,credentials:{accessKeyId,secretAccessKey},maxAttempts:2,requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED'})}
  if(cached.bucket!==bucket)throw coverError('CR_COVER_BUCKET_CHANGED',503)
  return cached
}
const options=()=>({abortSignal:AbortSignal.timeout(15000)})
const checkBytes=n=>{if(!Number.isSafeInteger(n)||n<30||n>COVER_MAX_BYTES)throw coverError('CR_COVER_SIZE',413)}
export async function signCoverUpload(id,bytes){
  checkBytes(bytes);const {client,bucket}=privateStorage()
  return getSignedUrl(client,new PutObjectCommand({Bucket:bucket,Key:coverTempKey(id),ContentType:'image/webp',ContentLength:bytes,CacheControl:'private, no-store'}),{expiresIn:COVER_UPLOAD_SECONDS,signableHeaders:new Set(['content-type','content-length','cache-control'])})
}
// Call only after an exclusive SQL claim. The final path is never exposed for PUT.
export async function copyVerifiedCover(id,bytes){
  checkBytes(bytes);const {client,bucket}=privateStorage(),temp=coverTempKey(id),final=coverFinalKey(id)
  const head=await client.send(new HeadObjectCommand({Bucket:bucket,Key:temp}),options())
  if(head.ContentLength!==bytes||head.ContentType!=='image/webp'||!head.ETag)throw coverError('CR_COVER_FILE_MISMATCH',400)
  const sample=await client.send(new GetObjectCommand({Bucket:bucket,Key:temp,Range:'bytes=0-29',IfMatch:head.ETag}),options())
  if(sample.ContentLength!==30||!sample.Body){sample.Body?.destroy?.();throw coverError('CR_COVER_INVALID_IMAGE',415)}
  if(!validCoverHeader(await sample.Body.transformToByteArray(),bytes))throw coverError('CR_COVER_INVALID_IMAGE',415)
  const result=await client.send(new CopyObjectCommand({Bucket:bucket,Key:final,CopySource:`${encodeURIComponent(bucket)}/${temp.split('/').map(encodeURIComponent).join('/')}`,CopySourceIfMatch:head.ETag,MetadataDirective:'REPLACE',ContentType:'image/webp',CacheControl:'private, no-store'}),options())
  if(!result.CopyObjectResult?.ETag)throw coverError('CR_COVER_COPY_UNCONFIRMED',503)
}
// Caller must have checked an owner/reader projection with a ready cover id.
export async function signReadyCover(id){
  const {client,bucket}=privateStorage()
  return {url:await getSignedUrl(client,new GetObjectCommand({Bucket:bucket,Key:coverFinalKey(id)}),{expiresIn:300}),expires_in:300}
}
export async function removeCoverTemp(id){const {client,bucket}=privateStorage();await client.send(new DeleteObjectCommand({Bucket:bucket,Key:coverTempKey(id)}),options())}
