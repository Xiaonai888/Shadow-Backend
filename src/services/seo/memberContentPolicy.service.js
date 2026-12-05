// Shadow title-only SEO: only content-bearing public story API paths in this policy.
// Mount at the application root BEFORE the existing /api/public router.
// Never use this matcher as the sole protection for other content or media APIs.
const CONTENT_PATHS = [
  /^\/api\/public\/stories(?:\/|$)/i,
  /^\/api\/public\/shadow-exclusive\/stories(?:\/|$)/i,
  /^\/api\/public\/(?:weekly-updates|story-updates|latest-episodes)\/?$/i,
]

export function memberContentProtectionEnabled(env = process.env) {
  return env.SHADOW_MEMBER_CONTENT_PROTECTION_ENABLED === 'true'
}

export function isMemberContentRequest(req) {
  // CORS preflight does not expose content and must retain existing behavior.
  if (String(req?.method || '').toUpperCase() === 'OPTIONS') return false
  // Express req.path is the raw pathname at the root; do not trust forwarded URL headers.
  const path = req?.path
  return typeof path === 'string' && CONTENT_PATHS.some(pattern => pattern.test(path))
}

export function hasReaderBearer(req) {
  const value = req?.headers?.authorization
  // Cheap shape check only. Signature, expiry, device session and account status
  // are still validated by the existing requireUser middleware.
  return typeof value === 'string' && value.length <= 8192 &&
    /^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)
}

export const MEMBER_CONTENT_LIMITS = Object.freeze({
  windowMs: 60_000,
  ip: 600,
  account: 180,
})
