import { rateLimit } from 'express-rate-limit'
import { requireUser } from './user.middleware.js'
import { createMemberContentAccess } from './memberContentAccess.middleware.js'
import { createMemberContentLimits } from './memberContentLimits.middleware.js'

// Do not mount or enable until frontend requests, proxy identity, cold/warm
// cache, session checks, public alternate routes and resource usage are verified.
// Existing protected Story Detail route block stays exactly as it is.
export function createMemberContentRuntime() {
  const { ipLimiter, accountLimiter } = createMemberContentLimits(rateLimit)
  return createMemberContentAccess({ requireUser, ipLimiter, accountLimiter })
}
