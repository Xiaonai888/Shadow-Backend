// Reject file-bearing API content types before any route or body parser reads them.
// Only these existing metadata routes use multipart; their route-level Multer
// middleware must remain upload.none(). Never add a binary-upload exception here.
const METADATA_MULTIPART = Object.freeze([
  ['POST', /^\/api\/slides\/?$/i],
  ['PUT', /^\/api\/slides\/[^/]+\/?$/i],
  ['PUT', /^\/api\/advertisements\/admin\/[^/]+\/?$/i],
  ['POST', /^\/api\/advertisements\/admin\/opening-rotation\/items\/?$/i],
  ['PUT', /^\/api\/advertisements\/admin\/opening-rotation\/items\/[^/]+\/?$/i],
  ['POST', /^\/api\/advertisements\/admin\/rotation\/[^/]+\/items\/?$/i],
  ['PUT', /^\/api\/advertisements\/admin\/rotation\/[^/]+\/items\/[^/]+\/?$/i],
  ['PUT', /^\/api\/shadow-mall\/admin\/promotion\/?$/i],
  ['POST', /^\/api\/shadow-mall\/admin\/promotions\/?$/i],
  ['PUT', /^\/api\/shadow-mall\/admin\/promotions\/[^/]+\/?$/i],
  ['POST', /^\/api\/shadow-mall\/admin\/publishers\/?$/i],
  ['PUT', /^\/api\/shadow-mall\/admin\/publishers\/[^/]+\/?$/i],
  ['POST', /^\/api\/shadow-mall\/products\/?$/i],
  ['PUT', /^\/api\/shadow-mall\/products\/[^/]+\/?$/i],
])
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
const TEXT_TYPES = new Set([
  'application/json',
  'application/x-www-form-urlencoded',
  'text/plain',
  'application/xml',
  'text/xml',
])
const MAX_DECLARED_METADATA_BYTES = 512 * 1024
const counters = {
  unsupportedContentType: 0,
  multipartRouteDenied: 0,
  metadataTooLarge: 0,
  missingContentType: 0,
}

function contentLength(headers) {
  const raw = headers['content-length']
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return Infinity
  const value = Number(raw)
  return Number.isSafeInteger(value) ? value : Infinity
}

export function classifyDirectUploadIngress(req) {
  const method = String(req.method || '').toUpperCase()
  const path = String(req.originalUrl || req.url || '').split('?')[0]
  if (!/^\/api(?:\/|$)/i.test(path) || READ_METHODS.has(method)) return null

  const headers = req.headers || {}
  const type = String(headers['content-type'] || '').split(';')[0].trim().toLowerCase()
  const length = contentLength(headers)

  if (!type) {
    return (length !== null && length > 0) || headers['transfer-encoding']
      ? 'missingContentType' : null
  }

  if (type === 'multipart/form-data') {
    if (!METADATA_MULTIPART.some(([verb, pattern]) => method === verb && pattern.test(path))) {
      return 'multipartRouteDenied'
    }
    // This is a declared-size check, not a streaming byte limit. The existing
    // upload.none() parser rejects file parts; no request stream is read here.
    return length !== null && length > MAX_DECLARED_METADATA_BYTES
      ? 'metadataTooLarge' : null
  }

  if (TEXT_TYPES.has(type) || /^application\/[a-z0-9!#$&^_.+-]+\+(?:json|xml)$/.test(type)) return null
  return 'unsupportedContentType'
}

// Process-local counts, not byte counters or durable audit logs. No filenames,
// URLs, authentication data or request bodies are stored.
export function getDirectUploadIngressSnapshot() {
  return { ...counters, rejectedRequests: Object.values(counters).reduce((sum, n) => sum + n, 0) }
}

export function directUploadIngressGuard(req, res, next) {
  const reason = classifyDirectUploadIngress(req)
  if (!reason) return next()
  counters[reason] += 1
  const tooLarge = reason === 'metadataTooLarge'
  res.set('Cache-Control', 'no-store')
  return res.status(tooLarge ? 413 : 415).json({
    ok: false,
    code: tooLarge ? 'MEDIA_METADATA_TOO_LARGE' : 'LEGACY_MEDIA_UPLOAD_DISABLED',
    message: tooLarge
      ? 'Metadata request is too large.'
      : 'Use Cloudflare R2 Direct Upload and send only supported metadata to the API.',
  })
}
