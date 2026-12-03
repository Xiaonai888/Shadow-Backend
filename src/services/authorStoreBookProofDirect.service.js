import { randomUUID } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { S3Client, HeadObjectCommand, GetObjectCommand, CopyObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'
import { signBookProofPut } from './authorStoreBookProofDirectSigning.service.js'

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const TYPES = Object.freeze({ 'image/jpeg':'jpg', 'image/png':'png', 'image/webp':'webp' })
const MAX_BYTES = 5 * 1024 * 1024
const AUDIENCE = 'shadow-book-proof-direct'
const ISSUER = 'shadow-backend'
let client

function fail(statusCode, message) { return Object.assign(new Error(message), { statusCode }) }
function config() {
  const c = {
    accountId: String(process.env.R2_ACCOUNT_ID || '').trim(),
    accessKeyId: String(process.env.R2_PRIVATE_ACCESS_KEY_ID || '').trim(),
    secretAccessKey: String(process.env.R2_PRIVATE_SECRET_ACCESS_KEY || '').trim(),
    bucket: String(process.env.R2_PRIVATE_BUCKET_NAME || '').trim(),
    secret: String(process.env.JWT_SECRET || '').trim(),
  }
  if (String(process.env.MEDIA_DIRECT_UPLOAD_ENABLED || '').toLowerCase() !== 'true' ||
      !/^[a-z0-9-]+$/i.test(c.accountId) || !/^[a-z0-9][a-z0-9-]{1,62}$/.test(c.bucket) ||
      !c.accessKeyId || !c.secretAccessKey || !c.secret || c.bucket === String(process.env.R2_BUCKET_NAME || '').trim()) {
    throw fail(503, 'Private shipping proof upload is unavailable')
  }
  return c
}
function validateIdentity({ userId, authorPageId, holdId }) {
  if (![userId,authorPageId,holdId].every(id => typeof id === 'string' && UUID.test(id))) throw fail(400,'Invalid shipping proof identity')
}
function validInput(mime,size) {
  return typeof mime === 'string' && Object.hasOwn(TYPES,mime) && Number.isSafeInteger(size) && size >= 16 && size <= MAX_BYTES
}
function tempKey(userId,holdId,proofId,mime) { return `author-book-proof-direct-temp/${userId}/${holdId}/${proofId}.${TYPES[mime]}` }
function send(c,command) {
  if (!client) client = new S3Client({ region:'auto', endpoint:`https://${c.accountId}.r2.cloudflarestorage.com`, credentials:{accessKeyId:c.accessKeyId,secretAccessKey:c.secretAccessKey}, maxAttempts:2 })
  return client.send(command,{abortSignal:AbortSignal.timeout(15000)})
}
export function initBookProofDirect({ userId,authorPageId,holdId,mimeType,fileSize }) {
  const c = config()
  validateIdentity({userId,authorPageId,holdId})
  if (!validInput(mimeType,fileSize)) throw fail(400,'Select a valid JPEG, PNG or WebP proof image up to 5 MB')
  const proofId = randomUUID()
  const key = tempKey(userId,holdId,proofId,mimeType)
  const upload_token = jwt.sign({v:1,userId,authorPageId,holdId,proofId,key,mime:mimeType,size:fileSize},c.secret,{audience:AUDIENCE,issuer:ISSUER,algorithm:'HS256',expiresIn:'15m'})
  return {upload_url:signBookProofPut(c,{key,mime:mimeType,size:fileSize}),upload_token,expires_in_seconds:300}
}
export function verifyBookProofDirect({userId,authorPageId,holdId,uploadToken}) {
  const c = config()
  validateIdentity({userId,authorPageId,holdId})
  if (typeof uploadToken !== 'string' || !uploadToken || uploadToken.length > 4096) throw fail(400,'Invalid shipping proof upload session')
  let p
  try { p = jwt.verify(uploadToken,c.secret,{audience:AUDIENCE,issuer:ISSUER,algorithms:['HS256']}) } catch { throw fail(400,'Shipping proof upload session expired or invalid') }
  if (p?.v !== 1 || p.userId !== userId || p.authorPageId !== authorPageId || p.holdId !== holdId || !UUID.test(p.proofId || '') || !validInput(p.mime,p.size) || p.key !== tempKey(userId,holdId,p.proofId,p.mime)) throw fail(403,'Upload does not belong to this book hold')
  return p
}
export function matchesBookProofHeader(bytes,mime,size) {
  const b = Buffer.from(bytes)
  if (b.length !== Math.min(size,32)) return false
  if (mime === 'image/jpeg') return b[0]===0xff && b[1]===0xd8 && b[2]===0xff
  if (mime === 'image/png') return b.length >= 24 && b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) && b.readUInt32BE(8)===13 && b.toString('ascii',12,16)==='IHDR' && b.readUInt32BE(16)>0 && b.readUInt32BE(20)>0
  if (mime === 'image/webp') return b.length>=20 && b.toString('ascii',0,4)==='RIFF' && b.toString('ascii',8,12)==='WEBP' && b.readUInt32LE(4)===size-8 && ['VP8 ','VP8L','VP8X'].includes(b.toString('ascii',12,16))
  return false
}
export async function promoteBookProofDirect(args) {
  const c = config()
  const p = verifyBookProofDirect(args)
  const head = await send(c,new HeadObjectCommand({Bucket:c.bucket,Key:p.key}))
  if (!head.ETag || Number(head.ContentLength)!==p.size || head.ContentType!==p.mime) throw fail(400,'Uploaded proof does not match the selected image')
  const count = Math.min(p.size,32)
  const object = await send(c,new GetObjectCommand({Bucket:c.bucket,Key:p.key,Range:`bytes=0-${count-1}`,IfMatch:head.ETag}))
  if (Number(object.ContentLength)!==count || object.ETag!==head.ETag || !object.Body) { object.Body?.destroy?.(); throw fail(400,'Shipping proof could not be verified') }
  const bytes = await object.Body.transformToByteArray()
  if (!matchesBookProofHeader(bytes,p.mime,p.size)) throw fail(415,'Shipping proof image format is invalid')
  // Each promotion gets its own key. Concurrent retries cannot overwrite a committed proof.
  const storageKey = `author-book-shipping-proofs/${p.authorPageId}/${p.holdId}/${randomUUID()}.${TYPES[p.mime]}`
  await send(c,new CopyObjectCommand({Bucket:c.bucket,Key:storageKey,CopySource:`${c.bucket}/${p.key}`,CopySourceIfMatch:head.ETag,MetadataDirective:'REPLACE',ContentType:p.mime,ContentDisposition:'inline',CacheControl:'private, no-store, no-cache, must-revalidate'}))
  return {proofId:p.proofId,storageKey,mimeType:p.mime,sizeBytes:p.size}
}
export async function cleanupBookProofDirect(args) {
  const c = config()
  const p = verifyBookProofDirect(args)
  await send(c,new DeleteObjectCommand({Bucket:c.bucket,Key:p.key}))
}
