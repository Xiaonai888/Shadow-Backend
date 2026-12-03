import { S3Client, PutObjectCommand, HeadObjectCommand, CopyObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { receiptError, receiptId } from './receiptAccess.service.js'

// Dedicated private bucket. Do not use the public author-post bucket.
// No GetObject is ever executed on Render; GET is only presigned for a later authorized reader.
const TYPES = new Set(['image/jpeg','image/png','image/webp'])
export function createReceiptR2({ env=process.env, now=Date.now, client, sign=getSignedUrl }={}) {
  const account=String(env.RECEIPT_R2_ACCOUNT_ID||'').trim()
  const bucket=String(env.RECEIPT_R2_BUCKET||'').trim()
  const accessKeyId=String(env.RECEIPT_R2_ACCESS_KEY_ID||'').trim()
  const secretAccessKey=String(env.RECEIPT_R2_SECRET_ACCESS_KEY||'').trim()
  if (!/^[a-f0-9]{32}$/i.test(account) || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) || !accessKeyId || !secretAccessKey) throw receiptError('RECEIPT_R2_NOT_CONFIGURED',503)
  const s3=client||new S3Client({ region:'auto',endpoint:`https://${account}.r2.cloudflarestorage.com`,forcePathStyle:true,credentials:{accessKeyId,secretAccessKey},requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED',maxAttempts:2 })
  const send=cmd=>s3.send(cmd,{abortSignal:AbortSignal.timeout(10000)})
  const keys=id=>({stage:`payment-receipts/staging/${receiptId(id)}`,sealed:`payment-receipts/sealed/${receiptId(id)}`})
  function validate(row) {
    const k=keys(row.submission_id)
    if (row.staging_key!==k.stage || row.sealed_key!==k.sealed || !TYPES.has(row.content_type) || !Number.isSafeInteger(row.byte_size) || row.byte_size<1 || row.byte_size>3145728) throw receiptError('RECEIPT_OBJECT_MISMATCH',409)
    return k
  }
  function check(head,row) {
    if (head?.ContentType!==row.content_type || head?.ContentLength!==row.byte_size || typeof head?.ETag!=='string' || !head.ETag || head.ETag.length>200) throw receiptError('RECEIPT_OBJECT_MISMATCH',409)
    return head
  }
  async function head(key) {
    try { return await send(new HeadObjectCommand({Bucket:bucket,Key:key})) }
    catch(e) { if(e?.$metadata?.httpStatusCode===404 || ['NotFound','NoSuchKey'].includes(e?.name)) return null; throw e }
  }
  return {
    async begin(row) {
      const k=validate(row)
      const expiresIn=Math.min(300,Math.floor((Date.parse(row.expires_at)-now())/1000))
      if (!Number.isSafeInteger(expiresIn)||expiresIn<1) throw receiptError('RECEIPT_TICKET_EXPIRED',409)
      // Browser supplies Content-Length automatically from the Blob. Never set it from JS.
      const cmd=new PutObjectCommand({Bucket:bucket,Key:k.stage,ContentType:row.content_type,ContentLength:row.byte_size,IfNoneMatch:'*'})
      const uploadUrl=await sign(s3,cmd,{expiresIn,signableHeaders:new Set(['content-type','content-length','if-none-match'])})
      const u=new URL(uploadUrl)
      const signed=(u.searchParams.get('X-Amz-SignedHeaders')||'').split(';')
      if (u.protocol!=='https:' || u.host!==`${account}.r2.cloudflarestorage.com` || !['content-type','content-length','if-none-match'].every(h=>signed.includes(h))) throw receiptError('RECEIPT_R2_SIGNING_FAILED',503)
      return {uploadUrl,objectKey:k.stage,headers:{'Content-Type':row.content_type,'If-None-Match':'*'}}
    },
    async seal(row) {
      const k=validate(row)
      // Retry after a successful copy / failed DB write without overwriting evidence.
      let dest=await head(k.sealed)
      if (dest) return check(dest,row)
      const source=await head(k.stage)
      if (!source) throw receiptError('RECEIPT_UPLOAD_MISSING',409)
      check(source,row)
      const cmd=new CopyObjectCommand({Bucket:bucket,Key:k.sealed,CopySource:`${bucket}/${k.stage}`,CopySourceIfMatch:source.ETag,MetadataDirective:'REPLACE',ContentType:row.content_type,CacheControl:'private, no-store',ContentDisposition:'attachment'})
      // R2-specific atomic create-only destination condition; signed by SDK.
      cmd.middlewareStack.add(next=>async args=>{args.request.headers['cf-copy-destination-if-none-match']='*';return next(args)},{step:'build',name:'receiptCreateOnlyCopy'})
      try { await send(cmd) }
      catch(e) { if(e?.$metadata?.httpStatusCode!==412) throw e }
      dest=await head(k.sealed)
      if (!dest) throw receiptError('RECEIPT_SEAL_UNAVAILABLE',503)
      check(dest,row)
      return dest
    },
    async readUrl(row) {
      const k=validate(row)
      if (row.state==='upload_pending'||!row.object_etag) throw receiptError('RECEIPT_NOT_FOUND',404)
      const dest=await head(k.sealed)
      if (!dest || check(dest,row).ETag!==row.object_etag) throw receiptError('RECEIPT_OBJECT_MISMATCH',409)
      return sign(s3,new GetObjectCommand({Bucket:bucket,Key:k.sealed}),{expiresIn:60})
    },
  }
}
