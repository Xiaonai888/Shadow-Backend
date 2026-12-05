import { requireUuid, referralCode } from './referralPolicy.service.js'
// Reuse existing shared cache through a small injected adapter. No new Redis,
// unbounded Map, timer or polling. The only cached field here is immutable code.
// Wallet / commission / eligibility / expiration / request status are live reads.
export function createReferralCache(sharedCache = null) {
  const key = userId => `shadow:referral:v1:code:${requireUuid(userId)}`
  return Object.freeze({
    async getCode(userId) {
      const k = key(userId)
      if (!sharedCache || typeof sharedCache.get !== 'function') return null
      try { const value = await sharedCache.get(k); return value == null ? null : referralCode(value) } catch { return null }
    },
    async setCode(userId, code) {
      const k = key(userId); const value = referralCode(code)
      // Adapter contract: set(key, value, ttlSeconds). Caller adapts actual cache API.
      try { if (typeof sharedCache?.set === 'function') await sharedCache.set(k,value,86400) } catch { /* cache is optional */ }
    },
    async invalidateCode(userId) {
      const k = key(userId)
      try { if (typeof sharedCache?.delete === 'function') await sharedCache.delete(k) } catch { /* never fail a financial transaction */ }
    },
  })
}
