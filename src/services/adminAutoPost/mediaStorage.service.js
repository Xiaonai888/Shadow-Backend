import { S3Client, HeadObjectCommand } from '@aws-sdk/client-s3'
import { verifyAdminFeatureUpload } from '../adminFeatureDirectUpload.service.js'
import { createAdminAutoPostMediaVerifier } from './media.service.js'

// Reuse current R2 and JWT configuration. No new environment variables, buckets or secrets.
// Only HEAD requests for finalized objects; the browser PUTs directly to R2.
export function createAdminAutoPostMediaStorage({env=process.env,verifyFeature=verifyAdminFeatureUpload,clientFactory=options=>new S3Client(options)}={}){
  let client
  async function head(key){
    // Defense in depth: only keys in the isolated Admin Auto Post namespace.
    if(typeof key!=='string'||!/^admin-auto-post\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/\d+-[0-9a-f-]{36}\.(jpg|png|webp)$/i.test(key))throw new Error('AAP_MEDIA_KEY_INVALID')
    const account=String(env.R2_ACCOUNT_ID||'').trim(),bucket=String(env.R2_BUCKET_NAME||'').trim(),accessKeyId=String(env.R2_ACCESS_KEY_ID||'').trim(),secretAccessKey=String(env.R2_SECRET_ACCESS_KEY||'').trim()
    if(!/^[a-f0-9]{32}$/i.test(account)||!bucket||!accessKeyId||!secretAccessKey)throw new Error('AAP_MEDIA_UNAVAILABLE')
    client ||= clientFactory({region:'auto',endpoint:`https://${account}.r2.cloudflarestorage.com`,credentials:{accessKeyId,secretAccessKey},maxAttempts:2})
    let result
    try{result=await client.send(new HeadObjectCommand({Bucket:bucket,Key:key}),{abortSignal:AbortSignal.timeout(10000)})}catch(e){
      if(e?.$metadata?.httpStatusCode===404||e?.name==='NotFound')throw Object.assign(new Error('AAP_MEDIA_NOT_FOUND'),{status:404})
      throw new Error('AAP_MEDIA_UNAVAILABLE')
    }
    return {size:result.ContentLength,mime:result.ContentType,etag:result.ETag}
  }
  return createAdminAutoPostMediaVerifier({verifyFeature,head,publicOrigin:()=>env.R2_PUBLIC_URL})
}
