import { createHash, createHmac, randomUUID } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { S3Client, HeadObjectCommand, GetObjectCommand, CopyObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'

const MAX = 2 * 1024 * 1024
const TYPES = Object.freeze({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' })
const UUID = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i
const OWNER = /^[a-zA-Z0-9_-]{4,128}$/
const AUDIENCE = 'shadow-admin-payout-receipt'
const ISSUER = 'shadow-backend'
let client
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode })
function config() {
  const c = { accountId: String(process.env.R2_ACCOUNT_ID || '').trim(), accessKeyId: String(process.env.R2_PRIVATE_ACCESS_KEY_ID || '').trim(), secretAccessKey: String(process.env.R2_PRIVATE_SECRET_ACCESS_KEY || '').trim(), bucket: String(process.env.R2_PRIVATE_BUCKET_NAME || '').trim(), secret: String(process.env.JWT_SECRET || '').trim() }
  if (!/^[a-z0-9-]+$/i.test(c.accountId) || !/^[a-z0-9][a-z0-9-]{1,62}$/.test(c.bucket) || !c.accessKeyId || !c.secretAccessKey || !c.secret || c.bucket === String(process.env.R2_BUCKET_NAME || '').trim()) throw fail(503, 'Private receipt storage unavailable')
  return c
}
function enabled() {
  if (String(process.env.MEDIA_DIRECT_UPLOAD_ENABLED || '').toLowerCase() !== 'true') throw fail(503, 'Direct receipt upload unavailable')
}
function identity(adminId, payoutId) {
  if (!OWNER.test(String(adminId || '')) || !UUID.test(String(payoutId || ''))) throw fail(403, 'Invalid receipt owner or payout')
  return { adminId: String(adminId), payoutId: String(payoutId) }
}
function valid(mime, size) { return typeof mime === 'string' && Object.hasOwn(TYPES, mime) && Number.isSafeInteger(size) && size >= 100 && size <= MAX }
const tempKey = (payoutId, id, mime) => `payout-receipt-direct-temp/${payoutId}/${id}.${TYPES[mime]}`
const encode = v => encodeURIComponent(String(v)).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
const hash = v => createHash('sha256').update(v).digest('hex')
const hmac = (k,v) => createHmac('sha256',k).update(v).digest()
function signPut(c, key, mime, size) {
  const host = `${c.accountId}.r2.cloudflarestorage.com`
  const date = new Date().toISOString().replace(/[:-]|\.\d{3}/g,'')
  const day = date.slice(0,8), scope = `${day}/auto/s3/aws4_request`
  const path = `/${[c.bucket,...key.split('/')].map(encode).join('/')}`
  const signed = 'content-length;content-type;host'
  const headers = `content-length:${size}\ncontent-type:${mime}\nhost:${host}\n`
  const params = {'X-Amz-Algorithm':'AWS4-HMAC-SHA256','X-Amz-Credential':`${c.accessKeyId}/${scope}`,'X-Amz-Date':date,'X-Amz-Expires':'300','X-Amz-SignedHeaders':signed}
  const query = Object.entries(params).map(([k,v])=>[encode(k),encode(v)]).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>`${k}=${v}`).join('&')
  const canonical = ['PUT',path,query,headers,signed,'UNSIGNED-PAYLOAD'].join('\n')
  const keySigning = hmac(hmac(hmac(hmac(`AWS4${c.secretAccessKey}`,day),'auto'),'s3'),'aws4_request')
  const sig = hmac(keySigning,['AWS4-HMAC-SHA256',date,scope,hash(canonical)].join('\n')).toString('hex')
  return `https://${host}${path}?${query}&X-Amz-Signature=${sig}`
}
function send(c, command) {
  if (!client) client = new S3Client({region:'auto',endpoint:`https://${c.accountId}.r2.cloudflarestorage.com`,credentials:{accessKeyId:c.accessKeyId,secretAccessKey:c.secretAccessKey},maxAttempts:2})
  return client.send(command,{abortSignal:AbortSignal.timeout(15000)})
}
export function initPayoutReceiptDirect({adminId,payoutId,mimeType,fileSize}) {
  enabled(); const c=config(); const ids=identity(adminId,payoutId)
  if (!valid(mimeType,fileSize)) throw fail(400,'Choose a PNG, JPG or WebP receipt between 100 bytes and 2 MB')
  const id=randomUUID(), key=tempKey(payoutId,id,mimeType)
  const upload_token=jwt.sign({v:1,...ids,id,key,mime:mimeType,size:fileSize},c.secret,{audience:AUDIENCE,issuer:ISSUER,algorithm:'HS256',expiresIn:'15m'})
  return {upload_token,upload_url:signPut(c,key,mimeType,fileSize),expires_in_seconds:300}
}
function verify(args) {
  enabled(); const c=config(); const ids=identity(args.adminId,args.payoutId)
  if (typeof args.uploadToken !== 'string' || args.uploadToken.length>4096) throw fail(400,'Invalid receipt upload session')
  let p
  try { p=jwt.verify(args.uploadToken,c.secret,{audience:AUDIENCE,issuer:ISSUER,algorithms:['HS256']}) } catch { throw fail(400,'Receipt upload session expired or invalid') }
  if (p?.v!==1 || p.adminId!==ids.adminId || p.payoutId!==ids.payoutId || !UUID.test(p.id||'') || !valid(p.mime,p.size) || p.key!==tempKey(ids.payoutId,p.id,p.mime)) throw fail(403,'Receipt does not belong to this payout')
  return {c,p}
}
export function matchesPayoutReceiptHeader(bytes,mime,size) {
  const b=Buffer.from(bytes)
  if (b.length!==32) return false
  if(mime==='image/jpeg') return b[0]===255&&b[1]===216&&b[2]===255
  if(mime==='image/png') return b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))&&b.readUInt32BE(8)===13&&b.toString('ascii',12,16)==='IHDR'&&b.readUInt32BE(16)>0&&b.readUInt32BE(20)>0&&b.readUInt32BE(16)*b.readUInt32BE(20)<=16000000
  if(mime==='image/webp') return b.toString('ascii',0,4)==='RIFF'&&b.readUInt32LE(4)===size-8&&b.toString('ascii',8,12)==='WEBP'&&['VP8 ','VP8L','VP8X'].includes(b.toString('ascii',12,16))&&!(b.toString('ascii',12,16)==='VP8X'&&(b[20]&2))
  return false
}
async function verifiedHead(c,key,mime,size) {
  const head=await send(c,new HeadObjectCommand({Bucket:c.bucket,Key:key}))
  if(!head.ETag||!valid(head.ContentType,Number(head.ContentLength))||(mime&&head.ContentType!==mime)||(size!==undefined&&Number(head.ContentLength)!==size)) throw fail(400,'Receipt does not match the uploaded image')
  const object=await send(c,new GetObjectCommand({Bucket:c.bucket,Key:key,Range:'bytes=0-31',IfMatch:head.ETag}))
  if(Number(object.ContentLength)!==32||object.ETag!==head.ETag||!object.Body){object.Body?.destroy?.();throw fail(400,'Receipt could not be verified')}
  if(!matchesPayoutReceiptHeader(await object.Body.transformToByteArray(),head.ContentType,Number(head.ContentLength))) throw fail(415,'Receipt image format is invalid')
  return head
}
export function isDirectPayoutReceiptPath(payoutId,path) {
  return UUID.test(String(payoutId||''))&&new RegExp(`^payouts/${payoutId}/r2-[a-f0-9-]{36}\\.(jpg|png|webp)$`,'i').test(String(path||''))
}
export async function promotePayoutReceiptDirect(args) {
  const {c,p}=verify(args)
  const head=await verifiedHead(c,p.key,p.mime,p.size)
  // Each concurrent attempt uses a different immutable key. The database selects the winner.
  const receiptPath=`payouts/${p.payoutId}/r2-${randomUUID()}.${TYPES[p.mime]}`
  await send(c,new CopyObjectCommand({Bucket:c.bucket,Key:receiptPath,CopySource:[c.bucket,...p.key.split('/')].map(encode).join('/'),CopySourceIfMatch:head.ETag,MetadataDirective:'REPLACE',ContentType:p.mime,CacheControl:'private, no-store',ContentDisposition:'inline',Metadata:{payout_id:p.payoutId}}))
  return receiptPath
}
export async function verifySavedPayoutReceipt(payoutId,receiptPath) {
  if(!isDirectPayoutReceiptPath(payoutId,receiptPath)) throw fail(400,'Invalid private receipt path')
  const c=config(), head=await verifiedHead(c,receiptPath)
  if(head.Metadata?.payout_id!==payoutId || !receiptPath.endsWith(`.${TYPES[head.ContentType]}`)) throw fail(400,'Receipt does not match this payout')
}
export async function deleteUncommittedPayoutReceipt(payoutId,receiptPath) {
  if(!isDirectPayoutReceiptPath(payoutId,receiptPath)) throw fail(400,'Invalid receipt path')
  const c=config(); await send(c,new DeleteObjectCommand({Bucket:c.bucket,Key:receiptPath}))
}
export async function cleanupPayoutReceiptTemp(args) {
  const {c,p}=verify(args); await send(c,new DeleteObjectCommand({Bucket:c.bucket,Key:p.key}))
}
