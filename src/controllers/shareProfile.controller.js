import { randomUUID } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { S3Client, HeadObjectCommand, GetObjectCommand, CopyObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3'
import { deleteR2ObjectByKey } from '../services/r2Storage.service.js'
import { createPresignedPutUrl } from '../services/storyVideoDirectUpload.service.js'
import { supabase } from '../config/supabase.js'

const CUSTOM_IMAGE_TTL_MS = 24 * 60 * 60 * 1000
const MAX_BYTES = 5 * 1024 * 1024
const AUDIENCE = 'shadow-share-profile-direct'
const ISSUER = 'shadow-backend'
const finalizing = new Set()
const cleanupWindows = new Map()
let client

function getSafeUserId(value) {
  return String(value || '').replace(/[^a-zA-Z0-9_-]/g, '')
}

function requestError(message, statusCode) {
  const error = new Error(message)
  error.statusCode = statusCode
  return error
}

async function getCustomImageKey(req, userId) {
  const type = req.query.type ?? 'reader'
  const safeUserId = getSafeUserId(userId)
  if (!safeUserId || safeUserId !== String(userId)) throw requestError('Invalid account identity', 400)
  if (type === 'reader') return `share-profile-temp/${safeUserId}.webp`
  if (type !== 'author') throw requestError('Invalid profile type', 400)
  const pageId = req.query.pageId
  if (typeof pageId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(pageId)) {
    throw requestError('Invalid author page identity', 400)
  }
  const { data, error } = await supabase.from('author_pages')
    .select('id').eq('id', pageId).eq('user_id', userId).maybeSingle()
  if (error) throw error
  if (!data) throw requestError('Author page not found', 404)
  return `share-profile-temp/author/${safeUserId}/${pageId}.webp`
}

function config() {
  const bucket = String(process.env.R2_BUCKET_NAME || '').trim()
  const publicUrl = String(process.env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, '')
  const account = String(process.env.R2_ACCOUNT_ID || '').trim()
  const accessKeyId = String(process.env.R2_ACCESS_KEY_ID || '').trim()
  const secretAccessKey = String(process.env.R2_SECRET_ACCESS_KEY || '').trim()
  if (!bucket || !publicUrl || !account || !accessKeyId || !secretAccessKey || !process.env.JWT_SECRET) {
    throw requestError('Cloudflare upload is temporarily unavailable', 503)
  }
  return { bucket, publicUrl, account, accessKeyId, secretAccessKey }
}

function r2(c) {
  if (!client) client = new S3Client({
    region: 'auto', endpoint: `https://${c.account}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey },
  })
  return client
}

function assertEnabled() {
  if (String(process.env.MEDIA_DIRECT_UPLOAD_ENABLED || '').toLowerCase() !== 'true') {
    throw requestError('Direct media upload is not enabled', 503)
  }
}

function actor(req) {
  const id = String(req.user?.user_id || '')
  if (!/^[a-zA-Z0-9_-]{4,128}$/.test(id)) throw requestError('Unauthorized', 401)
  return id
}

function validSize(size) {
  return Number.isSafeInteger(size) && size >= 32 && size <= MAX_BYTES
}

function tempPrefix(owner) {
  return `media-direct-temp/user/${owner}/share-profile-`
}

async function cleanupStale(c, owner) {
  const now = Date.now()
  if (cleanupWindows.size >= 5000) cleanupWindows.clear()
  if (now - (cleanupWindows.get(owner) || 0) < 3600000) return
  cleanupWindows.set(owner, now)
  const list = await r2(c).send(new ListObjectsV2Command({ Bucket: c.bucket, Prefix: tempPrefix(owner), MaxKeys: 500 }))
  await Promise.allSettled((list.Contents || []).filter(item => item.Key && item.LastModified && now - new Date(item.LastModified).getTime() > 1800000).map(item => deleteR2ObjectByKey(item.Key)))
}

function failure(res, error) {
  if (!error.statusCode) console.error('SHARE PROFILE DIRECT ERROR:', error)
  const status = error.statusCode || (error.$metadata?.httpStatusCode === 404 ? 404 : error.$metadata?.httpStatusCode === 412 ? 409 : 503)
  return res.status(status).json({ ok: false, message: error.statusCode ? error.message : 'Cloudflare upload could not be completed. Please retry.' })
}

export async function initShareProfileCustomImage(req, res) {
  try {
    assertEnabled()
    const owner = actor(req)
    const target = await getCustomImageKey(req, owner)
    const size = Number(req.body?.file_size)
    if (req.body?.mime_type !== 'image/webp') throw requestError('Choose a WebP image', 415)
    if (!validSize(size)) throw requestError('Image must be 5 MB or smaller', 413)
    const c = config()
    const key = `${tempPrefix(owner)}${Date.now()}-${randomUUID()}.webp`
    const upload_url = createPresignedPutUrl(key, 'image/webp', 300, size)
    const upload_token = jwt.sign({ v: 1, owner, target, key, size }, process.env.JWT_SECRET, {
      audience: AUDIENCE, issuer: ISSUER, expiresIn: '15m', algorithm: 'HS256',
    })
    void cleanupStale(c, owner).catch(() => {})
    return res.status(201).json({ ok: true, upload_url, upload_token })
  } catch (error) { return failure(res, error) }
}

function verifyWebp(bytes, size) {
  if (bytes.length < 30 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP' || bytes.readUInt32LE(4) !== size - 8) return false
  const kind = bytes.toString('ascii', 12, 16)
  let width, height
  if (kind === 'VP8X') {
    if (bytes[20] & 0x02) return false // no animation
    width = bytes.readUIntLE(24, 3) + 1
    height = bytes.readUIntLE(27, 3) + 1
  } else if (kind === 'VP8L' && bytes[20] === 0x2f) {
    const bits = bytes.readUInt32LE(21)
    width = (bits & 0x3fff) + 1
    height = ((bits >>> 14) & 0x3fff) + 1
  } else if (kind === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
    width = bytes.readUInt16LE(26) & 0x3fff
    height = bytes.readUInt16LE(28) & 0x3fff
  }
  return width === 1080 && height === 1920
}

export async function finalizeShareProfileCustomImage(req, res) {
  let targetLock = ''
  try {
    assertEnabled()
    const owner = actor(req)
    const target = await getCustomImageKey(req, owner)
    const c = config()
    let claims
    try {
      claims = jwt.verify(String(req.body?.upload_token || ''), process.env.JWT_SECRET, {
        audience: AUDIENCE, issuer: ISSUER, algorithms: ['HS256'],
      })
    } catch { throw requestError('Upload session is invalid or expired', 400) }
    const key = String(claims?.key || '')
    if (claims?.v !== 1 || claims.owner !== owner || claims.target !== target || !validSize(claims.size) || !key.startsWith(tempPrefix(owner)) || !/^\d+-[0-9a-f-]{36}\.webp$/.test(key.slice(tempPrefix(owner).length))) {
      throw requestError('Upload does not belong to this profile', 403)
    }
    if (finalizing.has(target)) throw requestError('Another profile upload is being finalized', 409)
    finalizing.add(target)
    targetLock = target
    const head = await r2(c).send(new HeadObjectCommand({ Bucket: c.bucket, Key: key }))
    if (!head.ETag || Number(head.ContentLength) !== claims.size || String(head.ContentType).toLowerCase() !== 'image/webp') {
      await deleteR2ObjectByKey(key).catch(() => {})
      throw requestError('Uploaded file does not match the selected image', 400)
    }
    const header = await r2(c).send(new GetObjectCommand({ Bucket: c.bucket, Key: key, Range: 'bytes=0-31', IfMatch: head.ETag }))
    const bytes = Buffer.from(await header.Body.transformToByteArray())
    if (!verifyWebp(bytes, claims.size)) {
      await deleteR2ObjectByKey(key).catch(() => {})
      throw requestError('Image must be a 1080 x 1920 WebP background', 415)
    }
    const now = Date.now()
    const expiresAt = new Date(now + CUSTOM_IMAGE_TTL_MS).toISOString()
    await r2(c).send(new CopyObjectCommand({
      Bucket: c.bucket, Key: target,
      CopySource: `${encodeURIComponent(c.bucket)}/${key.split('/').map(encodeURIComponent).join('/')}`,
      CopySourceIfMatch: head.ETag, MetadataDirective: 'REPLACE',
      ContentType: 'image/webp', CacheControl: 'public, max-age=300, must-revalidate',
      ContentDisposition: 'inline', Metadata: { expiresat: expiresAt, userid: owner },
    }))
    await deleteR2ObjectByKey(key).catch(() => {})
    const imageUrl = `${c.publicUrl}/${target}?v=${now}`
    return res.status(201).json({ ok: true, image_url: imageUrl, imageUrl, expires_at: expiresAt, expiresAt, lifetime_hours: 24 })
  } catch (error) { return failure(res, error) }
  finally { if (targetLock) finalizing.delete(targetLock) }
}

export async function deleteShareProfileCustomImage(req, res) {
  try {
    const userId = actor(req)
    await deleteR2ObjectByKey(await getCustomImageKey(req, userId))
    return res.status(200).json({ ok: true, message: 'Custom background deleted' })
  } catch (error) { return failure(res, error) }
}
