import { createCipheriv, randomBytes } from 'node:crypto'

const TTL_MS = 120_000
const AAD = Buffer.from('shadow-private-pdf-download-v1')
const configError = () => Object.assign(new Error('Private PDF direct delivery is not configured'), { code: 'PDF_DIRECT_CONFIG_INVALID' })

export function privatePdfDirectDownloadEnabled(env = process.env) {
  return env.SHADOW_PDF_DIRECT_DOWNLOAD_ENABLED === 'true'
}

export function createPrivatePdfDownloadGrant(product, { env = process.env, now = Date.now() } = {}) {
  if (!privatePdfDirectDownloadEnabled(env)) throw configError()
  const secret = String(env.SHADOW_PDF_DIRECT_TOKEN_KEY || '')
  if (!/^[a-f0-9]{64}$/i.test(secret)) throw configError()
  let url
  try { url = new URL(env.SHADOW_PDF_DIRECT_WORKER_URL) } catch { throw configError() }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash || url.pathname !== '/pdf') throw configError()

  const key = String(product?.pdf_storage_key || '')
  const author = String(product?.author_page_id || '')
  const rule = String(product?.access_rule || '').trim()
  if (product?.pdf_is_private !== true || !['Download after payment', 'Download and read online'].includes(rule) || !author || !key.startsWith(`author-private-pdfs/${author}/`) || Buffer.byteLength(key) > 1024 || /[\u0000-\u001f\u007f]/.test(key)) {
    throw Object.assign(new Error('Private PDF download is not permitted'), { code: 'PDF_DIRECT_ACCESS_DENIED', statusCode: 403 })
  }
  if (!Number.isSafeInteger(now)) throw configError()
  let expires = now + TTL_MS
  if (product.pdf_removed_at) {
    const protectionEnd = Date.parse(product.protection_expires_at || '')
    if (!Number.isFinite(protectionEnd) || protectionEnd <= now) throw Object.assign(new Error('PDF purchase protection has expired'), { code: 'PDF_PROTECTION_EXPIRED', statusCode: 410 })
    expires = Math.min(expires, protectionEnd)
  }
  const rawVersion = Number(product.pdf_version)
  const version = Number.isSafeInteger(rawVersion) && rawVersion > 0 ? rawVersion : 0
  const payload = Buffer.from(JSON.stringify({ v: 1, key, exp: expires, pdfVersion: version }))
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(secret, 'hex'), iv)
  cipher.setAAD(AAD)
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final(), cipher.getAuthTag()])
  return { ok: true, delivery: 'r2_worker', download_url: url.href, download_token: `${iv.toString('base64url')}.${encrypted.toString('base64url')}`, pdf_version: version, expires_at: new Date(expires).toISOString() }
}
