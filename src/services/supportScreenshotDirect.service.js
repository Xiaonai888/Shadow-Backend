import { createHash, createHmac, randomUUID } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { S3Client, HeadObjectCommand, GetObjectCommand, CopyObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'

const MAX_BYTES = 2 * 1024 * 1024
const TYPES = Object.freeze({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' })
const AUDIENCE = 'shadow-support-screenshot-direct'
const ISSUER = 'shadow-backend'
const ID = /^[a-zA-Z0-9_-]{4,128}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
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
      !c.accessKeyId || !c.secretAccessKey || !c.secret ||
      c.bucket === String(process.env.R2_BUCKET_NAME || '').trim()) {
    throw fail(503, 'Private screenshot upload is unavailable')
  }
  return c
}
function ownerId(value) {
  const owner = String(value || '')
  if (!ID.test(owner)) throw fail(401, 'Login required')
  return owner
}
function validInput(mime, size) {
  return typeof mime === 'string' && Object.hasOwn(TYPES, mime) && Number.isSafeInteger(size) && size >= 32 && size <= MAX_BYTES
}
function safeName(value, ext) {
  const base = String(value || 'screenshot').split(/[\\/]/).pop().replace(/\.[^.]*$/, '').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 100)
  return `${base || 'screenshot'}.${ext}`
}
const encode = value => encodeURIComponent(String(value)).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
const hmac = (key, value) => createHmac('sha256', key).update(value).digest()
const hash = value => createHash('sha256').update(value).digest('hex')
function signPut(c, key, mime, size) {
  const host = `${c.accountId}.r2.cloudflarestorage.com`
  const date = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '')
  const day = date.slice(0, 8)
  const scope = `${day}/auto/s3/aws4_request`
  const path = `/${[c.bucket, ...key.split('/')].map(encode).join('/')}`
  const headers = `content-length:${size}\ncontent-type:${mime}\nhost:${host}\n`
  const signed = 'content-length;content-type;host'
  const params = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${c.accessKeyId}/${scope}`,
    'X-Amz-Date': date,
    'X-Amz-Expires': '300',
    'X-Amz-SignedHeaders': signed,
  }
  const query = Object.entries(params).map(([k, v]) => [encode(k), encode(v)]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => `${k}=${v}`).join('&')
  const canonical = ['PUT', path, query, headers, signed, 'UNSIGNED-PAYLOAD'].join('\n')
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${c.secretAccessKey}`, day), 'auto'), 's3'), 'aws4_request')
  const signature = hmac(signingKey, ['AWS4-HMAC-SHA256', date, scope, hash(canonical)].join('\n')).toString('hex')
  return `https://${host}${path}?${query}&X-Amz-Signature=${signature}`
}
function send(c, command) {
  if (!client) client = new S3Client({ region: 'auto', endpoint: `https://${c.accountId}.r2.cloudflarestorage.com`, credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey }, maxAttempts: 2 })
  return client.send(command, { abortSignal: AbortSignal.timeout(15000) })
}
function tempKey(owner, id, ext) { return `support-screenshot-direct-temp/${owner}/${id}.${ext}` }

export function initSupportScreenshotDirect({ userId, mimeType, fileSize, fileName }) {
  const c = config()
  const owner = ownerId(userId)
  if (!validInput(mimeType, fileSize)) throw fail(400, 'Select a JPEG, PNG, WebP or GIF screenshot up to 2 MB')
  const id = randomUUID()
  const ext = TYPES[mimeType]
  const name = safeName(fileName, ext)
  const key = tempKey(owner, id, ext)
  const upload_token = jwt.sign({ v: 1, owner, id, key, mime: mimeType, size: fileSize, name }, c.secret, { audience: AUDIENCE, issuer: ISSUER, algorithm: 'HS256', expiresIn: '15m' })
  return { upload_url: signPut(c, key, mimeType, fileSize), upload_token, expires_in_seconds: 300 }
}

export function verifySupportScreenshotDirect({ userId, uploadToken }) {
  const c = config()
  const owner = ownerId(userId)
  let p
  try { p = jwt.verify(String(uploadToken || ''), c.secret, { audience: AUDIENCE, issuer: ISSUER, algorithms: ['HS256'] }) } catch { throw fail(400, 'Screenshot upload session is invalid or expired') }
  if (p?.v !== 1 || p.owner !== owner || !UUID.test(p.id || '') || !validInput(p.mime, p.size) ||
      p.key !== tempKey(owner, p.id, TYPES[p.mime]) || p.name !== safeName(p.name, TYPES[p.mime])) throw fail(403, 'Screenshot upload does not belong to this account')
  return { requestId: p.id }
}

export function matchesSupportScreenshotHeader(bytes, mime, size) {
  const b = Buffer.from(bytes)
  if (b.length < 32) return false
  if (mime === 'image/jpeg') return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
  if (mime === 'image/png') return b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) && b.readUInt32BE(8) === 13 && b.toString('ascii', 12, 16) === 'IHDR' && b.readUInt32BE(16) > 0 && b.readUInt32BE(20) > 0
  if (mime === 'image/webp') return b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' && b.readUInt32LE(4) === size - 8 && ['VP8 ', 'VP8L', 'VP8X'].includes(b.toString('ascii', 12, 16))
  if (mime === 'image/gif') return ['GIF87a', 'GIF89a'].includes(b.toString('ascii', 0, 6)) && b.readUInt16LE(6) > 0 && b.readUInt16LE(8) > 0
  return false
}

// Check for an existing ticket before promotion. Every promotion uses a unique key,
// so concurrent requests cannot replace a committed ticket screenshot.
// The temporary object remains available for safe retry until commit or lifecycle cleanup.
export async function promoteSupportScreenshotDirect({ userId, uploadToken }) {
  const c = config()
  const { requestId } = verifySupportScreenshotDirect({ userId, uploadToken })
  const p = jwt.verify(String(uploadToken), c.secret, { audience: AUDIENCE, issuer: ISSUER, algorithms: ['HS256'] })
  const storageKey = `support-screenshots/${p.owner}/${requestId}/direct-${randomUUID()}-${p.name}`
  const head = await send(c, new HeadObjectCommand({ Bucket: c.bucket, Key: p.key }))
  if (!head.ETag || Number(head.ContentLength) !== p.size || head.ContentType !== p.mime) throw fail(400, 'Uploaded screenshot does not match the selected file')
  const object = await send(c, new GetObjectCommand({ Bucket: c.bucket, Key: p.key, Range: 'bytes=0-31', IfMatch: head.ETag }))
  if (Number(object.ContentLength) !== 32 || object.ETag !== head.ETag || !object.Body) { object.Body?.destroy?.(); throw fail(400, 'Screenshot could not be verified') }
  const header = await object.Body.transformToByteArray()
  if (!matchesSupportScreenshotHeader(header, p.mime, p.size)) throw fail(415, 'Screenshot format does not match the selected file')
  await send(c, new CopyObjectCommand({ Bucket: c.bucket, Key: storageKey, CopySource: `${encode(c.bucket)}/${p.key.split('/').map(encode).join('/')}`, CopySourceIfMatch: head.ETag, MetadataDirective: 'REPLACE', ContentType: p.mime, CacheControl: 'private, no-store', Metadata: { user_id: p.owner, request_id: requestId, original_file_name: p.name } }))
  return { requestId, storageKey, fileName: p.name, mimeType: p.mime, fileSize: p.size }
}

// Invoke only after the support ticket has been committed. Lifecycle rules should
// remove abandoned temp objects under support-screenshot-direct-temp/ after one day.
export async function cleanupSupportScreenshotDirect({ userId, uploadToken }) {
  const c = config()
  verifySupportScreenshotDirect({ userId, uploadToken })
  const p = jwt.verify(String(uploadToken), c.secret, { audience: AUDIENCE, issuer: ISSUER, algorithms: ['HS256'] })
  await send(c, new DeleteObjectCommand({ Bucket: c.bucket, Key: p.key }))
}
