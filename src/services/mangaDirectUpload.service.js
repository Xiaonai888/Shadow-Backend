import jwt from 'jsonwebtoken'
import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { supabase } from '../config/supabase.js'

// Legacy server-side Manga processing is permanently retired.
// Retain only authenticated cancellation of previously issued upload sessions.
const MAX_BYTES = 5 * 1024 * 1024
const MIN_BYTES = 16
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
let client = null

function fail(statusCode, code, message, stage = 'upload') {
  const error = new Error(message)
  error.statusCode = statusCode
  error.code = code
  error.stage = stage
  return error
}

function requireOwner(value) {
  const id = String(value || '').trim()
  if (!UUID.test(id)) throw fail(401, 'MANGA_DIRECT_UNAUTHORIZED', 'A valid account is required.', 'auth')
  return id
}

function bucketConfig() {
  const account = String(process.env.R2_ACCOUNT_ID || '').trim()
  const accessKeyId = String(process.env.R2_ACCESS_KEY_ID || '').trim()
  const secretAccessKey = String(process.env.R2_SECRET_ACCESS_KEY || '').trim()
  const bucket = String(process.env.R2_BUCKET_NAME || '').trim()
  if (!account || !accessKeyId || !secretAccessKey || !bucket || !process.env.JWT_SECRET) {
    throw fail(503, 'MANGA_DIRECT_UNAVAILABLE', 'Manga media storage is not configured.', 'storage')
  }
  return { account, accessKeyId, secretAccessKey, bucket }
}

function r2() {
  if (!client) {
    const cfg = bucketConfig()
    client = new S3Client({
      region: 'auto',
      endpoint: `https://${cfg.account}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    })
  }
  return client
}

function validateFile(size, mime) {
  const bytes = Number(size)
  const type = String(mime || '').trim().toLowerCase()
  if (!Number.isSafeInteger(bytes) || bytes < MIN_BYTES || bytes > MAX_BYTES) {
    throw fail(413, 'MANGA_DIRECT_SIZE_INVALID', 'Manga image must be at most 5 MB.', 'init')
  }
  if (!TYPES.has(type)) {
    throw fail(415, 'MANGA_DIRECT_TYPE_UNSUPPORTED', 'Unsupported legacy Manga image format.', 'init')
  }
  return { size: bytes, mime: type }
}

function tokenClaims(token, owner) {
  let claims
  try {
    claims = jwt.verify(String(token || ''), process.env.JWT_SECRET, {
      audience: 'shadow-manga-direct',
      issuer: 'shadow-backend',
      algorithms: ['HS256'],
    })
  } catch {
    throw fail(401, 'MANGA_DIRECT_TOKEN_INVALID', 'Manga upload session expired or is invalid.', 'auth')
  }
  if (claims?.v !== 1 || claims?.purpose !== 'manga_page_v2' || claims?.owner !== owner || !UUID.test(String(claims.uploadId || ''))) {
    throw fail(403, 'MANGA_DIRECT_OWNER_MISMATCH', 'Manga upload belongs to a different account.', 'auth')
  }
  const file = validateFile(claims.size, claims.mime)
  const expectedKey = `temp-processing/manga-v2/${owner}/${claims.uploadId}/original`
  if (claims.key !== expectedKey) {
    throw fail(400, 'MANGA_DIRECT_KEY_INVALID', 'Manga upload session is invalid.', 'auth')
  }
  return { ...claims, ...file, key: expectedKey }
}

async function existingJob(owner, uploadId) {
  const { data, error } = await supabase
    .from('heavy_media_jobs')
    .select('id, job_type, temp_object_key')
    .eq('user_id', owner)
    .eq('idempotency_key', uploadId)
    .maybeSingle()
  if (error) throw fail(503, 'MANGA_DIRECT_JOB_LOOKUP_FAILED', 'Cannot check Manga processing status.', 'queue')
  return data || null
}

function retiredUpload() {
  return fail(410, 'MANGA_SERVER_PROCESSING_RETIRED', 'Manga must be processed on your device. Refresh Shadow and try again.', 'device_process')
}

// Compatibility exports fail closed, even if called outside the HTTP routes.
export async function createMangaDirectUploadSession() {
  throw retiredUpload()
}

export async function finalizeMangaDirectUploadSession() {
  throw retiredUpload()
}

export async function cancelMangaDirectUploadSession({ userId, uploadToken }) {
  const owner = requireOwner(userId)
  const claims = tokenClaims(uploadToken, owner)
  const previous = await existingJob(owner, claims.uploadId)
  if (previous) throw fail(409, 'MANGA_DIRECT_ALREADY_QUEUED', 'This Manga upload is already being processed.', 'cleanup')
  // Delete only the authenticated old temporary original, never published media.
  await r2().send(new DeleteObjectCommand({ Bucket: bucketConfig().bucket, Key: claims.key }))
  return { ok: true }
}
