import { MEMBER_CONTENT_LIMITS } from '../services/seo/memberContentPolicy.service.js'

// Reuse the existing express-rate-limit package. No raw X-Forwarded-For or
// CF-Connecting-IP is used for identity. Correct Express trust proxy/origin
// configuration MUST be verified in staging before enabling the gate.
export function createMemberContentLimits(rateLimit, limits = MEMBER_CONTENT_LIMITS) {
  if (typeof rateLimit !== 'function') throw new TypeError('rateLimit is required')
  const { windowMs, ip, account } = limits
  if (![windowMs, ip, account].every(value => Number.isSafeInteger(value) && value > 0)) {
    throw new TypeError('Invalid member content limits')
  }
  const base = {
    windowMs,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    passOnStoreError: false,
    message: { ok: false, code: 'MEMBER_CONTENT_RATE_LIMITED', message: 'Too many requests. Please try again later.' },
  }
  return {
    // Package default IP key handles IPv6 subnet grouping. Do not key by URL/ID.
    ipLimiter: rateLimit({ ...base, limit: ip }),
    accountLimiter: rateLimit({ ...base, limit: account, keyGenerator: req => `reader:${req.user.user_id}` }),
  }
}
