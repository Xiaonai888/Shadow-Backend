import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3'
import { markRequestDiagnostic } from './trafficDiagnostic.service.js'

const MAX_PAYLOAD_BYTES = 512 * 1024
const MAX_R2_CONCURRENT = 4
const R2_TIMEOUT_MS = 2000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
let client = null
let activeOperations = 0

function getConfig() {
  if (process.env.R2_EPISODE_CACHE_ENABLED !== 'true') return null
  const bucket = String(process.env.R2_EPISODE_CACHE_BUCKET_NAME || '').trim()
  const accountId = String(process.env.R2_ACCOUNT_ID || '').trim()
  const accessKeyId = String(process.env.R2_EPISODE_CACHE_ACCESS_KEY_ID || '').trim()
  const secretAccessKey = String(process.env.R2_EPISODE_CACHE_SECRET_ACCESS_KEY || '').trim()
  const reserved = [process.env.R2_BUCKET_NAME, process.env.R2_PRIVATE_BUCKET_NAME, process.env.R2_SUPPORT_CHAT_BUCKET_NAME].map(value => String(value || '').trim())
  if (!bucket || reserved.includes(bucket) || !accountId || !accessKeyId || !secretAccessKey) return null
  return { bucket, accountId, accessKeyId, secretAccessKey }
}

export function isEpisodeSharedContentEnabled() {
  return Boolean(getConfig())
}

function getClient(config) {
  if (!client) {
    client = new S3Client({
      region: 'auto',
      endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
      maxAttempts: 1,
    })
  }
  return client
}

function validPayload(value, identity) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
    value.story_id === identity.storyId && value.episode_id === identity.episodeId &&
    value.version === identity.version && Object.hasOwn(value, 'content') && Object.hasOwn(value, 'author_note'))
}

async function readObject(config, key, identity) {
  const signal = AbortSignal.timeout(R2_TIMEOUT_MS)
  let body
  try {
    const result = await getClient(config).send(new GetObjectCommand({ Bucket: config.bucket, Key: key }), { abortSignal: signal })
    body = result.Body
    const size = Number(result.ContentLength)
    if (!body || !Number.isSafeInteger(size) || size < 1 || size > MAX_PAYLOAD_BYTES) return null
    const chunks = []
    let bytes = 0
    const abort = () => body.destroy?.()
    signal.addEventListener('abort', abort, { once: true })
    try {
      if (signal.aborted) return null
      for await (const chunk of body) {
        const buffer = Buffer.from(chunk)
        bytes += buffer.length
        if (bytes > MAX_PAYLOAD_BYTES || signal.aborted) return null
        chunks.push(buffer)
      }
      if (bytes !== size || signal.aborted) return null
      const value = JSON.parse(Buffer.concat(chunks, bytes).toString('utf8'))
      return validPayload(value, identity) ? value : null
    } finally {
      signal.removeEventListener('abort', abort)
    }
  } finally {
    body?.destroy?.()
  }
}

function diagnostic(state) {
  markRequestDiagnostic({ episode_shared_content_cache: state })
}

export async function loadEpisodeSharedContent({ storyId, episodeId, version, load }) {
  if (typeof load !== 'function') throw new TypeError('Episode content loader required')
  const identity = { storyId, episodeId, version }
  const config = getConfig()
  if (!config || !UUID.test(storyId) || !UUID.test(episodeId) || !(version === 'legacy' || UUID.test(version)) || activeOperations >= MAX_R2_CONCURRENT) {
    diagnostic('bypass')
    return load()
  }

  const key = `episode-content-v1/${storyId}/${episodeId}/${version}.json`
  activeOperations += 1
  try {
    let canWrite = true
    try {
      const value = await readObject(config, key, identity)
      if (value) {
        diagnostic('hit')
        return value
      }
    } catch (error) {
      canWrite = error?.name === 'NoSuchKey' || error?.$metadata?.httpStatusCode === 404
    }

    diagnostic(canWrite ? 'miss' : 'r2_fallback')
    const value = await load()

    if (!validPayload(value, identity)) {
      markRequestDiagnostic({
        episode_shared_content_fill: 'invalid_payload',
      })
      return value
    }

    if (!canWrite) {
      markRequestDiagnostic({
        episode_shared_content_fill: 'read_failure',
      })
      return value
    }

    try {
      const serialized = JSON.stringify(value)
      const bytes = Buffer.byteLength(serialized)

      if (bytes <= MAX_PAYLOAD_BYTES) {
        await getClient(config).send(new PutObjectCommand({
          Bucket: config.bucket,
          Key: key,
          Body: serialized,
          ContentLength: bytes,
          ContentType: 'application/json',
          CacheControl: 'private, no-store',
        }), { abortSignal: AbortSignal.timeout(R2_TIMEOUT_MS) })

        markRequestDiagnostic({
          episode_shared_content_fill: 'stored',
          episode_shared_content_bytes: bytes,
        })
      } else {
        markRequestDiagnostic({
          episode_shared_content_fill: 'payload_too_large',
          episode_shared_content_bytes: bytes,
        })
      }
    } catch {
      diagnostic('write_fallback')

      markRequestDiagnostic({
        episode_shared_content_fill: 'write_failed',
      })
    }

    return value
  } finally {
    activeOperations -= 1
  }
}
