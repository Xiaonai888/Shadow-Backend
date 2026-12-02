import jwt from 'jsonwebtoken'

// One registry for feature-specific admin uploads. Future categories can be
// added here without duplicating the proof logic in mediaDirect.routes.js.
export const ADMIN_FEATURE_DIRECT_CATEGORIES = Object.freeze({
  admin_task_center_cover: Object.freeze({ scope: 'admin', folder: 'task-center/covers/direct', maxBytes: 5 * 1024 * 1024 }),
  admin_game_profile_spin: Object.freeze({ scope: 'admin', folder: 'game-profiles/spin/direct', maxBytes: 5 * 1024 * 1024 }),
  admin_game_profile_test: Object.freeze({ scope: 'admin', folder: 'game-profiles/test/direct', maxBytes: 5 * 1024 * 1024 }),
  admin_game_profile_shadow_realms: Object.freeze({ scope: 'admin', folder: 'game-profiles/shadow-realms/direct', maxBytes: 5 * 1024 * 1024 }),
})

const AUDIENCE = 'shadow-admin-feature-upload'
const ISSUER = 'shadow-backend'
const OWNER_PATTERN = /^[a-zA-Z0-9_-]{4,128}$/
const FILE_PATTERN = /^\d+-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/i

function fail(statusCode, message) {
  const error = new Error(message)
  error.statusCode = statusCode
  return error
}

function validKey(category, owner, key) {
  if (!Object.hasOwn(ADMIN_FEATURE_DIRECT_CATEGORIES, category) || !OWNER_PATTERN.test(owner)) return false
  const prefix = `${ADMIN_FEATURE_DIRECT_CATEGORIES[category].folder}/${owner}/`
  return typeof key === 'string' && key.startsWith(prefix) && FILE_PATTERN.test(key.slice(prefix.length))
}

export function adminFeatureProofFields({ role, owner, category, key }) {
  if (role !== 'admin' || !Object.hasOwn(ADMIN_FEATURE_DIRECT_CATEGORIES, category)) return {}
  if (!process.env.JWT_SECRET || !validKey(category, owner, key)) throw fail(500, 'Invalid direct upload proof configuration')
  return {
    feature_proof: jwt.sign({ purpose: 'admin-feature-upload', owner, category, key }, process.env.JWT_SECRET, {
      audience: AUDIENCE, issuer: ISSUER, expiresIn: '15m', algorithm: 'HS256',
    }),
  }
}

export function verifyAdminFeatureUpload(req, category) {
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
  if (claims?.purpose !== 'admin-feature-upload' || claims.owner !== owner || claims.category !== category || !validKey(category, owner, claims.key)) {
    throw fail(403, 'Cloudflare upload proof does not match this admin or feature')
  }
  return { key: claims.key, url: `${base}/${claims.key}` }
}
