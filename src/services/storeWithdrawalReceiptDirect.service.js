import { createHash, createHmac, randomUUID } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { S3Client, HeadObjectCommand, GetObjectCommand, CopyObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'
import { matchesPayoutReceiptHeader } from './adminStoryPayoutReceiptDirect.service.js'

const MAX = 2 * 1024 * 1024
const TYPES = Object.freeze({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' })
const UUID = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i
const OWNER = /^[a-zA-Z0-9_-]{4,128}$/
const AUDIENCE = 'shadow-admin-store-withdrawal-receipt'
const ISSUER = 'shadow-backend'
let client
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode })
const hash = value => createHash('sha256').update(value).digest('hex')
const hmac = (key, value) => createHmac('sha256', key).update(value).digest()
const encode = value => encodeURIComponent(String(value)).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)

function config() {
  const c = {
    accountId: String(process.env.R2_ACCOUNT_ID || '').trim(),
    accessKeyId: String(process.env.R2_PRIVATE_ACCESS_KEY_ID || '').trim(),
    secretAccessKey: String(process.env.R2_PRIVATE_SECRET_ACCESS_KEY || '').trim(),
    bucket: String(process.env.R2_PRIVATE_BUCKET_NAME || '').trim(),
    secret: String(process.env.JWT_SECRET || '').trim(),
  }
  const publicBucket = String(process.env.R2_BUCKET_NAME || '').trim()
  if (!/^[a-z0-9-]+$/i.test(c.accountId) || !/^[a-z0-9][a-z0-9-]{1,62}$/.test(c.bucket) || !c.accessKeyId || !c.secretAccessKey || !c.secret || !publicBucket || c.bucket === publicBucket) {
    throw fail(503, 'Private receipt storage unavailable')
  }
  return c
}
function enabled() {
  if (String(process.env.MEDIA_DIRECT_UPLOAD_ENABLED || '').toLowerCase() !== 'true') throw fail(503, 'Direct receipt upload unavailable')
}
function identity({ adminId, withdrawalId, transferReference }) {
  if (!OWNER.test(String(adminId || '')) || !UUID.test(String(withdrawalId || '')) || typeof transferReference !== 'string' || !transferReference.trim()) {
    throw fail(403, 'Invalid receipt owner, withdrawal or transfer')
  }
  return { adminId: String(adminId), withdrawalId: String(withdrawalId), transferHash: hash(transferReference) }
}
function valid(mime, size) {
  return typeof mime === 'string' && Object.hasOwn(TYPES, mime) && Number.isSafeInteger(size) && size >= 100 && size <= MAX
}
const tempKey = (withdrawalId, id, mime) => `store-withdrawal-receipt-direct-temp/${withdrawalId}/${id}.${TYPES[mime]}`

// SigV4 follows the existing private Story Payout signing approach. No public URL or public credentials.
function signedUrl(c, method, key, { mime, size, seconds } = {}) {
  const host = `${c.accountId}.r2.cloudflarestorage.com`
  const date = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '')
  const day = date.slice(0, 8), scope = `${day}/auto/s3/aws4_request`
  const path = `/${[c.bucket, ...key.split('/')].map(encode).join('/')}`
  const put = method === 'PUT'
  const signed = put ? 'content-length;content-type;host' : 'host'
  const headers = put ? `content-length:${size}\ncontent-type:${mime}\nhost:${host}\n` : `host:${host}\n`
  const params = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${c.accessKeyId}/${scope}`,
    'X-Amz-Date': date, 'X-Amz-Expires': String(seconds), 'X-Amz-SignedHeaders': signed,
  }
  const query = Object.entries(params).map(([k, v]) => [encode(k), encode(v)]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => `${k}=${v}`).join('&')
  const canonical = [method, path, query, headers, signed, 'UNSIGNED-PAYLOAD'].join('\n')
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${c.secretAccessKey}`, day), 'auto'), 's3'), 'aws4_request')
  const signature = hmac(signingKey, ['AWS4-HMAC-SHA256', date, scope, hash(canonical)].join('\n')).toString('hex')
  return `https://${host}${path}?${query}&X-Amz-Signature=${signature}`
}
function send(c, command) {
  if (!client) client = new S3Client({ region: 'auto', endpoint: `https://${c.accountId}.r2.cloudflarestorage.com`, credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey }, maxAttempts: 2 })
  return client.send(command, { abortSignal: AbortSignal.timeout(15000) })
}
export function initStoreWithdrawalReceiptDirect(args) {
  enabled()
  const c = config(), ids = identity(args)
  const { mimeType, fileSize } = args
  if (!valid(mimeType, fileSize)) throw fail(400, 'Choose a PNG, JPG or WebP receipt between 100 bytes and 2 MB')
  const id = randomUUID(), key = tempKey(ids.withdrawalId, id, mimeType)
  const upload_token = jwt.sign({ v: 1, ...ids, id, key, mime: mimeType, size: fileSize }, c.secret, { audience: AUDIENCE, issuer: ISSUER, algorithm: 'HS256', expiresIn: '15m' })
  return { upload_token, upload_url: signedUrl(c, 'PUT', key, { mime: mimeType, size: fileSize, seconds: 300 }), expires_in_seconds: 300 }
}
function verify(args) {
  enabled()
  const c = config(), ids = identity(args)
  if (typeof args.uploadToken !== 'string' || !args.uploadToken || args.uploadToken.length > 4096) throw fail(400, 'Invalid receipt upload session')
  let p
  try { p = jwt.verify(args.uploadToken, c.secret, { audience: AUDIENCE, issuer: ISSUER, algorithms: ['HS256'] }) }
  catch { throw fail(400, 'Receipt upload session expired or invalid') }
  if (p?.v !== 1 || p.adminId !== ids.adminId || p.withdrawalId !== ids.withdrawalId || p.transferHash !== ids.transferHash || !UUID.test(p.id || '') || !valid(p.mime, p.size) || p.key !== tempKey(ids.withdrawalId, p.id, p.mime)) {
    throw fail(403, 'Receipt does not belong to this withdrawal and transfer')
  }
  return { c, p }
}
async function verifiedHead(c, key, mime, size) {
  const head = await send(c, new HeadObjectCommand({ Bucket: c.bucket, Key: key }))
  if (!head.ETag || !valid(head.ContentType, Number(head.ContentLength)) || (mime && head.ContentType !== mime) || (size !== undefined && Number(head.ContentLength) !== size)) throw fail(400, 'Receipt does not match the selected image')
  const object = await send(c, new GetObjectCommand({ Bucket: c.bucket, Key: key, Range: 'bytes=0-31', IfMatch: head.ETag }))
  if (Number(object.ContentLength) !== 32 || object.ETag !== head.ETag || !object.Body) {
    object.Body?.destroy?.()
    throw fail(400, 'Receipt could not be verified')
  }
  if (!matchesPayoutReceiptHeader(await object.Body.transformToByteArray(), head.ContentType, Number(head.ContentLength))) throw fail(415, 'Receipt image header is invalid')
  return head
}
export function isDirectStoreReceiptPath(withdrawalId, path) {
  const id = String(withdrawalId || '')
  if (!UUID.test(id)) return false
  // Validate the full key with a fixed pattern; never interpolate a supplied ID into a regex.
  const key = String(path || '')
  const match = /^store-withdrawals\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\/r2-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.(jpg|png|webp)$/i.exec(key)
  return match !== null && match[0] === key && match[1].toLowerCase() === id.toLowerCase()
}
export async function promoteStoreWithdrawalReceiptDirect(args) {
  const { c, p } = verify(args)
  const head = await verifiedHead(c, p.key, p.mime, p.size)
  const path = `store-withdrawals/${p.withdrawalId}/r2-${randomUUID()}.${TYPES[p.mime]}`
  // An immutable unique destination avoids overwriting any concurrent winner.
  await send(c, new CopyObjectCommand({ Bucket: c.bucket, Key: path, CopySource: [c.bucket, ...p.key.split('/')].map(encode).join('/'), CopySourceIfMatch: head.ETag, MetadataDirective: 'REPLACE', ContentType: p.mime, CacheControl: 'private, no-store', ContentDisposition: 'inline', Metadata: { withdrawal_id: p.withdrawalId, transfer_hash: p.transferHash } }))
  return path
}
export async function verifySavedStoreReceiptDirect(withdrawalId, path, transferReference) {
  if (!isDirectStoreReceiptPath(withdrawalId, path) || typeof transferReference !== 'string' || !transferReference.trim()) throw fail(400, 'Invalid private receipt path or transfer')
  const c = config(), head = await verifiedHead(c, path)
  if (head.Metadata?.withdrawal_id !== withdrawalId || head.Metadata?.transfer_hash !== hash(transferReference) || !path.endsWith(`.${TYPES[head.ContentType]}`)) throw fail(400, 'Receipt does not match this withdrawal')
}
export async function getSignedStoreReceiptUrl(withdrawalId, path, transferReference) {
  await verifySavedStoreReceiptDirect(withdrawalId, path, transferReference)
  return signedUrl(config(), 'GET', path, { seconds: 60 })
}
export async function deleteUncommittedStoreReceipt(withdrawalId, path) {
  if (!isDirectStoreReceiptPath(withdrawalId, path)) throw fail(400, 'Invalid private receipt path')
  const c = config()
  await send(c, new DeleteObjectCommand({ Bucket: c.bucket, Key: path }))
}
export async function cleanupStoreReceiptTemp(args) {
  const { c, p } = verify(args)
  await send(c, new DeleteObjectCommand({ Bucket: c.bucket, Key: p.key }))
}
