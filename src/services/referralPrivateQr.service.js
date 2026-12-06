// Shared private Cloudflare R2 credentials and image-header validator.
// The reader uploads directly to R2; Render receives only metadata.
// A submitted image is NOT a verified bank account or proof of payment.
import { randomUUID } from 'node:crypto'
import { ReferralError, requireUuid, pageNumber, paged } from './referralPolicy.service.js'
import { bodyFields, queryFields, referralHandler as handle } from '../routes/referralHttp.js'
const TYPES=Object.freeze({'image/png':'png','image/jpeg':'jpg','image/webp':'webp'})
const MAX=2*1024*1024
const fail=(code,status=400)=>{throw new ReferralError(code,status)}
const text=(v,min,max)=>{if(typeof v!=='string'||v.trim().length<min||v.trim().length>max||/[\x00-\x1f\x7f]/.test(v))fail('REFERRAL_PAYMENT_PROFILE_INVALID');return v.trim()}
const imageOk=(mime,bytes)=>Object.hasOwn(TYPES,mime)&&Number.isSafeInteger(bytes)&&bytes>=100&&bytes<=MAX
const tempKey=r=>`referral-qr-temp/${r.user_id}/${r.id}.${TYPES[r.mime]}`
const finalKey=(r,id)=>`referral-qr-review/${r.user_id}/${r.id}/${id}.${TYPES[r.mime]}`
const keyParts=(user,key)=>{
  const u=requireUuid(user)
  const m=typeof key==='string'&&/^referral-qr-review\/([a-f0-9-]{36})\/([a-f0-9-]{36})\/([a-f0-9-]{36})\.(png|jpg|webp)$/.exec(key)
  if(!m||m[1]!==u)fail('REFERRAL_PRIVATE_QR_UNAVAILABLE',503)
  return {user:u,review:requireUuid(m[2]),object:requireUuid(m[3]),ext:m[4]}
}
function draft(r,user){
  if(!r||typeof r!=='object'||Array.isArray(r)||r.user_id!==user||!['uploading','pending','discarded'].includes(r.status)||!imageOk(r.mime,r.bytes))fail('REFERRAL_INVALID_DATABASE_RESPONSE',503)
  requireUuid(r.id);return r
}
function view(r){return {id:r.id,user_id:r.user_id,bank_name:r.bank_name,account_name:r.account_name,status:r.status,created_at:r.created_at,submitted_at:r.submitted_at,verified:false}}
const dbError=(error)=>{const statuses={REFERRAL_DISABLED:503,REFERRAL_ACCOUNT_NOT_ELIGIBLE:403,REFERRAL_QR_NOT_FOUND:404,REFERRAL_QR_REVIEW_ALREADY_OPEN:409,REFERRAL_QR_UPLOAD_EXPIRED:409,REFERRAL_QR_DAILY_LIMIT:429,REFERRAL_PAYMENT_PROFILE_INVALID:400,REFERRAL_WITHDRAWAL_NOT_FOUND:404};if(Object.hasOwn(statuses,error?.message))fail(error.message,statuses[error.message]);fail('REFERRAL_OPERATION_FAILED',503)}

// Existing private R2 bucket, not the public media bucket. Lazy SDK loading
// keeps the read-only/mutation-off startup path independent of R2 config.
export function createReferralPrivateQrStorage(env=process.env){
 let runtime
 async function getRuntime(){
  if(!runtime){
   const account=String(env.R2_ACCOUNT_ID||'').trim(),bucket=String(env.R2_PRIVATE_BUCKET_NAME||'').trim(),accessKeyId=String(env.R2_PRIVATE_ACCESS_KEY_ID||'').trim(),secretAccessKey=String(env.R2_PRIVATE_SECRET_ACCESS_KEY||'').trim()
   if(env.MEDIA_DIRECT_UPLOAD_ENABLED!=='true'||!/^[a-z0-9-]+$/i.test(account)||!/^[a-z0-9][a-z0-9-]{1,62}$/.test(bucket)||bucket===String(env.R2_BUCKET_NAME||'').trim()||!accessKeyId||!secretAccessKey)fail('REFERRAL_PRIVATE_QR_UNAVAILABLE',503)
   const [sdk,{getSignedUrl},{matchesPayoutReceiptHeader}]=await Promise.all([import('@aws-sdk/client-s3'),import('@aws-sdk/s3-request-presigner'),import('./adminStoryPayoutReceiptDirect.service.js')])
   runtime={sdk,getSignedUrl,matchesPayoutReceiptHeader,bucket,client:new sdk.S3Client({region:'auto',endpoint:`https://${account}.r2.cloudflarestorage.com`,credentials:{accessKeyId,secretAccessKey},maxAttempts:2,requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED'})}
  }
  return runtime
 }
 const send=(c,cmd)=>c.client.send(cmd,{abortSignal:AbortSignal.timeout(15000)})
 async function head(c,key){return send(c,new c.sdk.HeadObjectCommand({Bucket:c.bucket,Key:key}))}
 return Object.freeze({
  async init(r){const c=await getRuntime();const expires=300;const url=await c.getSignedUrl(c.client,new c.sdk.PutObjectCommand({Bucket:c.bucket,Key:tempKey(r),ContentType:r.mime,ContentLength:r.bytes}),{expiresIn:expires,signableHeaders:new Set(['content-length','content-type'])});const signed=new URL(url).searchParams.get('X-Amz-SignedHeaders')?.split(';')||[];if(!signed.includes('content-length')||!signed.includes('content-type'))fail('REFERRAL_PRIVATE_QR_UNAVAILABLE',503);return {upload_url:url,expires_in_seconds:expires,headers:{'Content-Type':r.mime}}},
  async promote(r){
   const c=await getRuntime(),key=tempKey(r),h=await head(c,key)
   if(!h.ETag||h.ContentType!==r.mime||Number(h.ContentLength)!==r.bytes)fail('REFERRAL_PAYMENT_PROFILE_INVALID')
   const sample=await send(c,new c.sdk.GetObjectCommand({Bucket:c.bucket,Key:key,Range:'bytes=0-31',IfMatch:h.ETag}))
   if(!sample.Body||Number(sample.ContentLength)!==32||sample.ETag!==h.ETag){sample.Body?.destroy?.();fail('REFERRAL_PAYMENT_PROFILE_INVALID')}
   if(!c.matchesPayoutReceiptHeader(await sample.Body.transformToByteArray(),r.mime,r.bytes))fail('REFERRAL_PAYMENT_PROFILE_INVALID')
   const immutable=finalKey(r,randomUUID())
   await send(c,new c.sdk.CopyObjectCommand({Bucket:c.bucket,Key:immutable,CopySource:[c.bucket,...key.split('/')].map(encodeURIComponent).join('/'),CopySourceIfMatch:h.ETag,MetadataDirective:'REPLACE',ContentType:r.mime,CacheControl:'private, no-store',ContentDisposition:'inline',Metadata:{referral_user_id:r.user_id,referral_review_id:r.id}}))
   return immutable
  },
  async deleteCandidate(user,key){keyParts(user,key);const c=await getRuntime();await send(c,new c.sdk.DeleteObjectCommand({Bucket:c.bucket,Key:key}))},
  async sign(user,key){const p=keyParts(user,key),c=await getRuntime(),h=await head(c,key);if(!imageOk(h.ContentType,Number(h.ContentLength))||TYPES[h.ContentType]!==p.ext||h.Metadata?.referral_user_id!==p.user||h.Metadata?.referral_review_id!==p.review)fail('REFERRAL_PRIVATE_QR_UNAVAILABLE',503);return {qr_url:await c.getSignedUrl(c.client,new c.sdk.GetObjectCommand({Bucket:c.bucket,Key:key}),{expiresIn:120}),expires_at:new Date(Date.now()+120000).toISOString()}}
 })
}
export function registerReferralPrivateQrRoutes({readerRouter,adminRouter,db,readerWriteLimit,storage=createReferralPrivateQrStorage()}={}){
 if(typeof readerWriteLimit!=='function')throw new TypeError('Referral write limiter required')
 const user=req=>requireUuid(req.user?.user_id)
 // Owner check duplicated at the sensitive endpoint, in addition to mount middleware.
 const owner=req=>{if(String(req.admin?.role||'').toLowerCase()!=='owner')fail('REFERRAL_FORBIDDEN',403)}
 async function rpc(action,args={}){const {data,error}=await db.rpc('shadow_referral_qr_review_server_v1',{p_action:action,p_user:null,p_id:null,p_bank:null,p_account:null,p_mime:null,p_bytes:null,p_key:null,p_page:1,...args});if(error)dbError(error);if(!data||typeof data!=='object')fail('REFERRAL_INVALID_DATABASE_RESPONSE',503);return data}
 readerRouter.get('/payment/profile/review',handle(async req=>{queryFields(req);const u=user(req),r=await rpc('mine',{p_user:u});return Object.keys(r).length?view(draft(r,u)):null}))
 readerRouter.post('/payment/profile/init',readerWriteLimit,handle(async req=>{queryFields(req);const b=bodyFields(req,['bank_name','account_name','mime_type','file_size'],['bank_name','account_name','mime_type','file_size']);const u=user(req);if(!imageOk(b.mime_type,b.file_size))fail('REFERRAL_PAYMENT_PROFILE_INVALID');const r=draft(await rpc('init',{p_user:u,p_bank:text(b.bank_name,1,120),p_account:text(b.account_name,2,150),p_mime:b.mime_type,p_bytes:b.file_size}),u);if(r.status!=='uploading')fail('REFERRAL_QR_REVIEW_ALREADY_OPEN',409);return {...view(r),...await storage.init(r)}}))
 readerRouter.post('/payment/profile/finalize',readerWriteLimit,handle(async req=>{queryFields(req);const b=bodyFields(req,['id'],['id']),u=user(req),id=requireUuid(b.id);const r=draft(await rpc('upload',{p_user:u,p_id:id}),u);if(r.id!==id)fail('REFERRAL_INVALID_DATABASE_RESPONSE',503);if(r.status==='pending')return view(r);if(r.status!=='uploading')fail('REFERRAL_QR_NOT_FOUND',404);const key=await storage.promote(r);if(keyParts(u,key).review!==id)fail('REFERRAL_INVALID_DATABASE_RESPONSE',503);const result=draft(await rpc('submit',{p_user:u,p_id:id,p_key:key}),u);if(result.id!==id||result.status!=='pending'||keyParts(u,result.object_key).review!==id)fail('REFERRAL_INVALID_DATABASE_RESPONSE',503);if(result.object_key!==key)await storage.deleteCandidate(u,key).catch(()=>{});return view(result)}))
 readerRouter.post('/payment/profile/discard',readerWriteLimit,handle(async req=>{queryFields(req);const b=bodyFields(req,['id'],['id']),u=user(req);return view(draft(await rpc('discard',{p_user:u,p_id:requireUuid(b.id)}),u))}))
 adminRouter.get('/payment-profiles',handle(async req=>{owner(req);const q=queryFields(req,['page']),page=pageNumber(q.page??1),rows=await rpc('admin_list',{p_page:page});if(!Array.isArray(rows)||rows.some(r=>r.status!=='pending'))fail('REFERRAL_INVALID_DATABASE_RESPONSE',503);return paged(rows.map(view),page)}))
 adminRouter.get('/payment-profiles/:id',handle(async req=>{owner(req);queryFields(req);const id=requireUuid(req.params.id),r=await rpc('admin_detail',{p_id:id});draft(r,requireUuid(r.user_id));if(r.id!==id||r.status!=='pending'||keyParts(r.user_id,r.object_key).review!==id)fail('REFERRAL_INVALID_DATABASE_RESPONSE',503);return {...view(r),...await storage.sign(r.user_id,r.object_key)}}))
 adminRouter.get('/withdrawals/:id',handle(async req=>{owner(req);queryFields(req);const id=requireUuid(req.params.id),{data:r,error}=await db.rpc('shadow_referral_admin_withdrawal_detail_server_v1',{p_request:id});if(error)dbError(error);if(!r||r.id!==id||typeof r.amount_usd!=='string'||!/^[0-9]+(?:\.[0-9]{1,2})?$/.test(r.amount_usd)||Number(r.amount_usd)<10||typeof r.diamonds!=='string'||!/^\d+(?:\.\d{1,8})?$/.test(r.diamonds))fail('REFERRAL_INVALID_DATABASE_RESPONSE',503);const u=requireUuid(r.user_id),p=r.payment_profile;let profile=null;if(p){profile={id:requireUuid(p.id),bank_name:text(p.bank_name,1,120),account_name:text(p.account_name,2,150),...await storage.sign(u,p.qr_object_key)}}return {id,user_id:u,diamonds:r.diamonds,amount_usd:r.amount_usd,status:r.status,requested_at:r.requested_at,resolved_at:r.resolved_at,payment_profile:profile}}))
 // No admin approval or settlement handler: a QR image is not independent
 // payee verification. Keep withdrawalReady disabled until that is implemented.
}
