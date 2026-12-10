import { S3Client, DeleteObjectCommand } from '@aws-sdk/client-s3'
import { coverTempKey, coverFinalKey } from './coverPolicy.js'
import { cleanupStorageConfig, cleanupError, cleanupId, CLEANUP_DELETE_TIMEOUT_MS } from './coverCleanupPolicy.js'

let cached
// Validate before claiming a lease; revalidate before every deletion. Only private
// relationship cover keys are possible, never character profiles or public media.
export function assertCoverCleanupStorage() {
  const config = cleanupStorageConfig()
  if (cached && (cached.bucket !== config.bucket || cached.account !== config.account || cached.accessKeyId !== config.accessKeyId || cached.secretAccessKey !== config.secretAccessKey)) throw cleanupError('CR_CLEANUP_STORAGE_CHANGED')
  if (!cached) cached = { ...config, client: new S3Client({ region: 'auto', forcePathStyle: true,
    endpoint: `https://${config.account}.r2.cloudflarestorage.com`, credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    maxAttempts: 2, requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED' }) }
  return true
}
export async function deleteRetiredCoverObjects(id) {
  const cover = cleanupId(id)
  for (const key of [coverTempKey(cover), coverFinalKey(cover)]) {
    assertCoverCleanupStorage()
    // DeleteObject is idempotent for missing keys. Any failed request prevents success acknowledgement.
    await cached.client.send(new DeleteObjectCommand({ Bucket: cached.bucket, Key: key }), { abortSignal: AbortSignal.timeout(CLEANUP_DELETE_TIMEOUT_MS) })
  }
}
