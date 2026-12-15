const TTL_SECONDS = 120
const configError = () => Object.assign(new Error('Private PDF direct delivery is not configured'), { code: 'PDF_DIRECT_CONFIG_INVALID' })
const expiredError = () => Object.assign(new Error('PDF purchase protection has expired'), { code: 'PDF_PROTECTION_EXPIRED', statusCode: 410 })

export function privatePdfDirectDownloadEnabled(env = process.env) {
  return env.SHADOW_PDF_DIRECT_DOWNLOAD_ENABLED === 'true'
}

async function signExistingPrivateObject(key, options) {
  const { signPrivatePdfDownloadUrl } = await import('./privatePdfStorage.service.js')
  return signPrivatePdfDownloadUrl(key, options)
}

// Call only after verifyPurchasedPdf. Signing is local; no R2 read here.
export async function createPrivatePdfDownloadGrant(product, {
  env = process.env, now = Date.now(), sign = signExistingPrivateObject,
} = {}) {
  if (!privatePdfDirectDownloadEnabled(env)) throw configError()
  const key = String(product?.pdf_storage_key || '')
  const author = String(product?.author_page_id || '')
  const rule = String(product?.access_rule || '').trim()
  if (product?.pdf_is_private !== true || !['Download after payment', 'Download and read online'].includes(rule) || !author || !key.startsWith(`author-private-pdfs/${author}/`) || key.length <= `author-private-pdfs/${author}/`.length || Buffer.byteLength(key) > 1024 || /[\u0000-\u001f\u007f]/.test(key)) {
    throw Object.assign(new Error('Private PDF download is not permitted'), { code: 'PDF_DIRECT_ACCESS_DENIED', statusCode: 403 })
  }
  if (!Number.isSafeInteger(now)) throw configError()
  const signingTime = Math.floor(now / 1000) * 1000
  let expiresIn = TTL_SECONDS
  if (product.pdf_removed_at) {
    const protectionEnd = Date.parse(product.protection_expires_at || '')
    if (!Number.isFinite(protectionEnd) || protectionEnd <= now) throw expiredError()
    expiresIn = Math.min(expiresIn, Math.floor((protectionEnd - signingTime) / 1000))
  }
  const expires = signingTime + expiresIn * 1000
  if (expiresIn < 1 || expires <= now) throw expiredError()
  const rawVersion = Number(product.pdf_version)
  const version = Number.isSafeInteger(rawVersion) && rawVersion > 0 ? rawVersion : 0
  let url
  try {
    url = await sign(key, { expiresIn, signingDate: new Date(signingTime) })
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || parsed.hash || !/^(?:[a-z0-9][a-z0-9.-]*\.)?[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/i.test(parsed.hostname) || parsed.searchParams.get('X-Amz-Algorithm') !== 'AWS4-HMAC-SHA256' || !/^[a-f0-9]{64}$/i.test(parsed.searchParams.get('X-Amz-Signature') || '') || Number(parsed.searchParams.get('X-Amz-Expires')) !== expiresIn) throw configError()
  } catch { throw configError() }
  return { ok: true, delivery: 'r2_presigned', download_url: url, pdf_version: version, expires_at: new Date(expires).toISOString() }
}
