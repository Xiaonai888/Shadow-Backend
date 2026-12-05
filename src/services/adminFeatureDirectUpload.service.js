import jwt from 'jsonwebtoken'

// One registry for feature-specific admin uploads. Future categories can be
// added here without duplicating the proof logic in mediaDirect.routes.js.
export const ADMIN_FEATURE_DIRECT_CATEGORIES = Object.freeze({
  admin_auto_post_image: Object.freeze({
    scope: 'admin',
    folder: 'admin-auto-post',
    maxBytes: 2 * 1024 * 1024,
    folderScoped: true,
  }),
  admin_studio_brush_image: Object.freeze({ scope: 'admin', folder: 'shadow-studio/brushes/shadow-studio/direct', maxBytes: 25 * 1024 * 1024, folderScoped: true, studioBrush: 'image' }),
  admin_studio_brush_abr: Object.freeze({ scope: 'admin', folder: 'shadow-studio/brushes/shadow-studio/direct', maxBytes: 25 * 1024 * 1024, folderScoped: true, studioBrush: 'abr' }),
  admin_studio_brush_thumbnail: Object.freeze({ scope: 'admin', folder: 'shadow-studio/brush-thumbnails/shadow-studio/direct', maxBytes: 2 * 1024 * 1024, folderScoped: true }),
  admin_media_folder_cover: Object.freeze({ scope: 'admin', folder: 'media-library/folders/direct', maxBytes: 5 * 1024 * 1024, folderScoped: true }),
  admin_task_center_cover: Object.freeze({ scope: 'admin', folder: 'task-center/covers/direct', maxBytes: 5 * 1024 * 1024 }),
  admin_game_profile_spin: Object.freeze({ scope: 'admin', folder: 'game-profiles/spin/direct', maxBytes: 5 * 1024 * 1024 }),
  admin_game_profile_test: Object.freeze({ scope: 'admin', folder: 'game-profiles/test/direct', maxBytes: 5 * 1024 * 1024 }),
  admin_game_profile_shadow_realms: Object.freeze({ scope: 'admin', folder: 'game-profiles/shadow-realms/direct', maxBytes: 5 * 1024 * 1024 }),
})

const AUDIENCE = 'shadow-admin-feature-upload'
const ISSUER = 'shadow-backend'
const OWNER_PATTERN = /^[a-zA-Z0-9_-]{4,128}$/
const FILE_PATTERN = /^\d+-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|gif|avif|abr)$/i

function fail(statusCode, message) {
  const error = new Error(message)
  error.statusCode = statusCode
  return error
}

export function isAdminFeatureTarget(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value)
}

function validKey(category, owner, key, target = '') {
  if (!Object.hasOwn(ADMIN_FEATURE_DIRECT_CATEGORIES, category) || !OWNER_PATTERN.test(owner)) return false
  const policy = ADMIN_FEATURE_DIRECT_CATEGORIES[category]
  if (policy.folderScoped && !isAdminFeatureTarget(target)) return false
  const prefix = `${policy.folder}/${owner}/${policy.folderScoped ? `${target}/` : ''}`
  if (typeof key !== 'string' || !key.startsWith(prefix) || !FILE_PATTERN.test(key.slice(prefix.length))) return false
  const extension = key.split('.').at(-1).toLowerCase()
  if (policy.studioBrush === 'abr') return extension === 'abr'
  if (policy.studioBrush === 'image') return ['jpg', 'png', 'webp', 'gif', 'avif'].includes(extension)
  return ['jpg', 'png', 'webp'].includes(extension)
}

export function adminFeatureProofFields({ role, owner, category, key, target = '' }) {
  if (role !== 'admin' || !Object.hasOwn(ADMIN_FEATURE_DIRECT_CATEGORIES, category)) return {}
  if (!process.env.JWT_SECRET || !validKey(category, owner, key, target)) throw fail(500, 'Invalid direct upload proof configuration')
  return {
    feature_proof: jwt.sign({ purpose: 'admin-feature-upload', owner, category, key, ...(ADMIN_FEATURE_DIRECT_CATEGORIES[category].folderScoped ? { target, issued_at_ms: Date.now() } : {}) }, process.env.JWT_SECRET, {
      audience: AUDIENCE, issuer: ISSUER, expiresIn: '15m', algorithm: 'HS256',
    }),
  }
}

export function verifyAdminFeatureUpload(req, category, target = '') {
  const owner = String(req.admin?.admin_id || '').trim()
  const proof = req.body?.feature_proof
  const base = String(process.env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, '')
  let url
  try { url = new URL(base) } catch { /* fail below */ }
  if (!process.env.JWT_SECRET || !url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw fail(503, 'Cloudflare upload verification is unavailable')
  }
  if (!OWNER_PATTERN.test(owner) || typeof proof !== 'string' || !proof || proof.length > 4096) {
    throw fail(400, 'Cloudflare upload proof is required')
  }
  let claims
  try {
    claims = jwt.verify(proof, process.env.JWT_SECRET, { audience: AUDIENCE, issuer: ISSUER, algorithms: ['HS256'] })
  } catch { throw fail(400, 'Cloudflare upload proof is invalid or expired') }
  if (claims?.purpose !== 'admin-feature-upload' || claims.owner !== owner || claims.category !== category || !validKey(category, owner, claims.key, target) ||
    (ADMIN_FEATURE_DIRECT_CATEGORIES[category]?.folderScoped && (claims.target !== target || !Number.isSafeInteger(claims.issued_at_ms)))) {
    throw fail(403, 'Cloudflare upload proof does not match this admin or feature')
  }
  return { key: claims.key, url: `${base}/${claims.key}`, ...(ADMIN_FEATURE_DIRECT_CATEGORIES[category].folderScoped ? { issuedAt: claims.issued_at_ms } : {}) }
}

// Only the Studio brush categories may use these extra file types and limits.
export function studioBrushExtension(policy, mime) {
  const types = policy.studioBrush === 'abr'
    ? { 'application/octet-stream': 'abr' }
    : { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' }
  return Object.hasOwn(types, mime) ? types[mime] : ''
}

// Header checks are format screening, not a complete brush/image decoder.
export function studioBrushExtraHeaderMatches(bytes, mime, size) {
  if (mime === 'application/octet-stream') {
    return bytes.length >= 4 && [1, 2, 6, 7, 10].includes(bytes.readUInt16BE(0))
  }
  if (mime === 'image/gif') {
    return bytes.length >= 13 && ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6)) &&
      bytes.readUInt16LE(6) > 0 && bytes.readUInt16LE(8) > 0
  }
  if (mime === 'image/avif') {
    if (bytes.length < 16 || bytes.toString('ascii', 4, 8) !== 'ftyp') return false
    const boxSize = bytes.readUInt32BE(0)
    if (boxSize < 16 || boxSize > size || boxSize % 4 !== 0) return false
    if (['avif', 'avis'].includes(bytes.toString('ascii', 8, 12))) return true
    for (let i = 16; i + 4 <= Math.min(boxSize, bytes.length); i += 4) {
      if (['avif', 'avis'].includes(bytes.toString('ascii', i, i + 4))) return true
    }
  }
  return false
}
