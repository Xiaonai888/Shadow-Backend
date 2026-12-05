import {
  hasReaderBearer,
  isMemberContentRequest,
  memberContentProtectionEnabled,
} from '../services/seo/memberContentPolicy.service.js'

function reject(res, status, code, message) {
  return res.status(status).json({ ok: false, code, message })
}

// Dependencies are injected for isolated tests; the runtime adapter supplies the
// real existing auth and Express rate-limit middleware. No route is mounted here.
export function createMemberContentAccess({
  requireUser, ipLimiter, accountLimiter,
  enabled = memberContentProtectionEnabled,
} = {}) {
  if ([requireUser, ipLimiter, accountLimiter, enabled].some(fn => typeof fn !== 'function')) {
    throw new TypeError('Member content protection requires authentication and both limiters')
  }
  return function memberContentAccess(req, res, next) {
    if (!enabled() || !isMemberContentRequest(req)) return next()
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Robots-Tag', 'noindex, nosnippet, noimageindex')
    // All IDs and query strings share one IP budget. A missing or malformed token
    // must not reach the session/account check or story cache.
    const handle = (middleware, proceed) => {
      try {
        const result = middleware(req, res, error => {
          if (error) return next(error)
          if (res.headersSent || res.writableEnded || res.destroyed) return
          try { return proceed() } catch (err) { return next(err) }
        })
        if (result && typeof result.catch === 'function') return result.catch(next)
        return result
      } catch (error) { return next(error) }
    }
    return handle(ipLimiter, () => {
      if (!hasReaderBearer(req)) {
        return reject(res, 401, 'TOKEN_REQUIRED', 'Please sign in to continue.')
      }
      return handle(requireUser, () => {
        // Only the existing authenticated reader middleware may establish identity.
        if (req.user?.type !== 'reader' || !req.user?.user_id) {
          return reject(res, 403, 'WRONG_TOKEN_TYPE', 'Reader account token is required')
        }
        return handle(accountLimiter, () => next())
      })
    })
  }
}
