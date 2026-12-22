// Shared private Admin R2 storage. New writes never fall back to legacy storage.
const fail = (code, message) => Object.assign(new Error(message), { statusCode: 503, code })
const value = (env, key) => String(env[key] || '').trim()
const bucketPattern = /^[a-z0-9][a-z0-9-]{1,62}$/
const clients = new Map()

export const ADMIN_MEDIA_PREFIXES = Object.freeze({
  storyPayout: 'payouts/',
  storyPayoutTemp: 'payout-receipt-direct-temp/',
  storeWithdrawal: 'store-withdrawals/',
  storeWithdrawalTemp: 'store-withdrawal-receipt-direct-temp/',
  knowledgeWord: 'shadow-knowledge/word/',
})

export function getAdminMediaConfig(env = process.env) {
  const c = {
    accountId: value(env, 'R2_ACCOUNT_ID'),
    accessKeyId: value(env, 'R2_ADMIN_ACCESS_KEY_ID'),
    secretAccessKey: value(env, 'R2_ADMIN_SECRET_ACCESS_KEY'),
    bucket: value(env, 'R2_ADMIN_BUCKET_NAME'),
    secret: value(env, 'JWT_SECRET'),
    legacy: false,
  }
  if (!/^[a-z0-9-]+$/i.test(c.accountId) || !bucketPattern.test(c.bucket) ||
      !c.accessKeyId || !c.secretAccessKey || !c.secret ||
      !value(env, 'R2_BUCKET_NAME') || c.bucket === value(env, 'R2_BUCKET_NAME') ||
      c.bucket === value(env, 'R2_PRIVATE_BUCKET_NAME')) {
    throw fail('ADMIN_MEDIA_CONFIG_INVALID', 'Admin private media storage unavailable')
  }
  return c
}

// Existing private PDF credentials are used only to read historical R2 receipts.
// Match the existing private PDF service's fallback, but never mix credential pairs.
export function getLegacyReceiptConfig(env = process.env) {
  const privateAccess = value(env, 'R2_PRIVATE_ACCESS_KEY_ID')
  const privateSecret = value(env, 'R2_PRIVATE_SECRET_ACCESS_KEY')
  const hasPrivate = Boolean(privateAccess || privateSecret)
  const c = {
    accountId: value(env, 'R2_ACCOUNT_ID'),
    accessKeyId: hasPrivate ? privateAccess : value(env, 'R2_ACCESS_KEY_ID'),
    secretAccessKey: hasPrivate ? privateSecret : value(env, 'R2_SECRET_ACCESS_KEY'),
    bucket: value(env, 'R2_PRIVATE_BUCKET_NAME'),
    legacy: true,
  }
  if (!/^[a-z0-9-]+$/i.test(c.accountId) || !bucketPattern.test(c.bucket) ||
      !c.accessKeyId || !c.secretAccessKey || !value(env, 'R2_BUCKET_NAME') ||
      c.bucket === value(env, 'R2_BUCKET_NAME') || c.bucket === value(env, 'R2_ADMIN_BUCKET_NAME')) {
    throw fail('LEGACY_RECEIPT_CONFIG_INVALID', 'Historical private receipt storage unavailable')
  }
  return c
}

// Only a confirmed missing-object response permits a legacy lookup. Never retry
// authorization, service, signature, integrity or validation errors in another bucket.
export function isMissingAdminMediaObject(error) {
  const name = error?.name || error?.Code || error?.code
  return error?.$metadata?.httpStatusCode === 404 && ['NotFound', 'NoSuchKey'].includes(name)
}

export async function resolveSavedAdminMedia(verifyObject, env = process.env) {
  const current = getAdminMediaConfig(env)
  try {
    const head = await verifyObject(current)
    return { config: current, head }
  } catch (error) {
    if (!isMissingAdminMediaObject(error)) throw error
    const old = getLegacyReceiptConfig(env)
    const head = await verifyObject(old)
    return { config: old, head }
  }
}

export async function sendAdminMedia(c, command) {
  const { S3Client, HeadObjectCommand, GetObjectCommand } = await import('@aws-sdk/client-s3')
  if (c.legacy && !(command instanceof HeadObjectCommand || command instanceof GetObjectCommand)) {
    throw fail('LEGACY_RECEIPT_READ_ONLY', 'Historical receipt storage is read only')
  }
  if (command?.input?.Bucket !== c.bucket) throw fail('ADMIN_MEDIA_BUCKET_MISMATCH', 'Storage bucket mismatch')
  let entry = clients.get(c.legacy ? 'legacy' : 'admin')
  if (!entry || ['accountId', 'bucket', 'accessKeyId', 'secretAccessKey'].some(key => entry.config[key] !== c[key])) {
    entry?.client.destroy()
    entry = { config: { accountId: c.accountId, bucket: c.bucket, accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey }, client: new S3Client({
      region: 'auto', endpoint: `https://${c.accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey }, maxAttempts: 2,
    }) }
    clients.set(c.legacy ? 'legacy' : 'admin', entry)
  }
  return entry.client.send(command, { abortSignal: AbortSignal.timeout(15000) })
}
