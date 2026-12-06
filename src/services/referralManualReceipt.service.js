// Manual Owner bank-app settlement only. A private image is not bank API proof.
// Direct R2 upload; no image bytes travel through Render. No author payout keys.
import { createHash, randomUUID } from 'node:crypto'
import { ReferralError, requireUuid } from './referralPolicy.service.js'
const TYPES=Object.freeze({'image/png':'png','image/jpeg':'jpg','image/webp':'webp'})
const MAX=2*1024*1024, AUD='shadow-referral-manual-receipt', ISS='shadow-backend'
const fail=(code='REFERRAL_MANUAL_RECEIPT_INVALID',status=400)=>{throw new ReferralError(code,status)}
const hash=s=>createHash('sha256').update(s).digest('hex')
export function validManualReceiptImage(mime,size){return typeof mime==='string'&&Object.hasOwn(TYPES,mime)&&Number.isSafeInteger(size)&&size>=100&&size<=MAX}
const temp=(request,id,mime)=>`referral-payout-receipt-temp/${request}/${id}.${TYPES[mime]}`
export function manualReceiptKey(request,key){
 const id=requireUuid(request),m=typeof key==='string'&&/^referral-payout-receipts\/([a-f0-9-]{36})\/r2-([a-f0-9-]{36})\.(png|jpg|webp)$/.exec(key)
 if(!m||m[1]!==id||requireUuid(m[2])!==m[2])fail();return key
}
function binding(ctx){
 const request=requireUuid(ctx.request),actor=requireUuid(ctx.actor)
 if(typeof ctx.reference!=='string'||ctx.reference.length<4||ctx.reference.length>120||typeof ctx.amount!=='string'||!/^\d{1,12}\.\d{2}$/.test(ctx.amount))fail()
 return {request,actor,binding:hash(JSON.stringify([request,actor,ctx.reference,ctx.amount]))}
}
// SDK and JWT are loaded lazily, using the existing private R2 credentials.
export function createReferralManualReceiptStorage(env=process.env){
 let runtime
 async function get(){
  if(!runtime){
   const account=String(env.R2_ACCOUNT_ID||'').trim(),bucket=String(env.R2_PRIVATE_BUCKET_NAME||'').trim(),accessKeyId=String(env.R2_PRIVATE_ACCESS_KEY_ID||'').trim(),secretAccessKey=String(env.R2_PRIVATE_SECRET_ACCESS_KEY||'').trim(),secret=String(env.JWT_SECRET||'').trim()
   if(env.MEDIA_DIRECT_UPLOAD_ENABLED!=='true'||!/^[a-z0-9-]+$/i.test(account)||!/^[a-z0-9][a-z0-9-]{1,62}$/.test(bucket)||bucket===String(env.R2_BUCKET_NAME||'').trim()||!accessKeyId||!secretAccessKey||!secret)fail('REFERRAL_MANUAL_RECEIPT_UNAVAILABLE',503)
   const [sdk,{getSignedUrl},{default:jwt},{matchesPayoutReceiptHeader}]=await Promise.all([import('@aws-sdk/client-s3'),import('@aws-sdk/s3-request-presigner'),import('jsonwebtoken'),import('./adminStoryPayoutReceiptDirect.service.js')])
   runtime={sdk,getSignedUrl,jwt,matchesPayoutReceiptHeader,bucket,secret,client:new sdk.S3Client({region:'auto',endpoint:`https://${account}.r2.cloudflarestorage.com`,credentials:{accessKeyId,secretAccessKey},maxAttempts:2,requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED'})}
  }
  return runtime
 }
 const send=(c,command)=>c.client.send(command,{abortSignal:AbortSignal.timeout(15000)})
 async function verifiedHead(c,key,mime,size){
  const h=await send(c,new c.sdk.HeadObjectCommand({Bucket:c.bucket,Key:key}))
  if(!h.ETag||!validManualReceiptImage(h.ContentType,Number(h.ContentLength))||(mime!==undefined&&h.ContentType!==mime)||(size!==undefined&&Number(h.ContentLength)!==size))fail()
  const o=await send(c,new c.sdk.GetObjectCommand({Bucket:c.bucket,Key:key,Range:'bytes=0-31',IfMatch:h.ETag}))
  if(!o.Body||Number(o.ContentLength)!==32||o.ETag!==h.ETag){o.Body?.destroy?.();fail()}
  if(!c.matchesPayoutReceiptHeader(await o.Body.transformToByteArray(),h.ContentType,Number(h.ContentLength)))fail()
  return h
 }
 return Object.freeze({
  async init(ctx,mime,size){
   const b=binding(ctx);if(!validManualReceiptImage(mime,size))fail();const c=await get(),id=randomUUID(),key=temp(b.request,id,mime)
   const upload_url=await c.getSignedUrl(c.client,new c.sdk.PutObjectCommand({Bucket:c.bucket,Key:key,ContentType:mime,ContentLength:size}),{expiresIn:300,signableHeaders:new Set(['content-length','content-type'])})
   const signed=new URL(upload_url).searchParams.get('X-Amz-SignedHeaders')?.split(';')||[]
   if(!signed.includes('content-length')||!signed.includes('content-type'))fail('REFERRAL_MANUAL_RECEIPT_UNAVAILABLE',503)
   const upload_token=c.jwt.sign({v:1,...b,id,key,mime,size},c.secret,{audience:AUD,issuer:ISS,algorithm:'HS256',expiresIn:'15m'})
   return {upload_url,upload_token,expires_in_seconds:300,headers:{'Content-Type':mime}}
  },
  async promote(ctx,token){
   const b=binding(ctx);if(typeof token!=='string'||token.length>4096)fail();const c=await get();let p
   try{p=c.jwt.verify(token,c.secret,{audience:AUD,issuer:ISS,algorithms:['HS256']})}catch{fail()}
   if(p?.v!==1||p.request!==b.request||p.actor!==b.actor||p.binding!==b.binding||!validManualReceiptImage(p.mime,p.size)||requireUuid(p.id)!==p.id||p.key!==temp(b.request,p.id,p.mime))fail()
   const head=await verifiedHead(c,p.key,p.mime,p.size),key=`referral-payout-receipts/${b.request}/r2-${randomUUID()}.${TYPES[p.mime]}`
   await send(c,new c.sdk.CopyObjectCommand({Bucket:c.bucket,Key:key,CopySource:[c.bucket,...p.key.split('/')].map(encodeURIComponent).join('/'),CopySourceIfMatch:head.ETag,MetadataDirective:'REPLACE',ContentType:p.mime,CacheControl:'private, no-store',ContentDisposition:'inline',Metadata:{referral_request_id:b.request,referral_binding:b.binding}}))
   const saved=await verifiedHead(c,key,p.mime,p.size)
   if(saved.Metadata?.referral_request_id!==b.request||saved.Metadata?.referral_binding!==b.binding)fail()
   return key
  },
  async sign(request,key){
   manualReceiptKey(request,key);const c=await get(),h=await verifiedHead(c,key)
   if(h.Metadata?.referral_request_id!==requireUuid(request)||!key.endsWith('.'+TYPES[h.ContentType]))fail()
   return {receipt_url:await c.getSignedUrl(c.client,new c.sdk.GetObjectCommand({Bucket:c.bucket,Key:key}),{expiresIn:120}),expires_at:new Date(Date.now()+120000).toISOString()}
  }
 })
}
