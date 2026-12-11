// Pure policy. The caller must provide authoritative lifetime earnings as of the sale.
// Do not use wallet balance, client data, or a stale display cache.
export const AUTHOR_INCOME_PROTECTION_LIMIT_USD = 10000
export const AUTHOR_INCOME_PROTECTION_MIN_SHARE = 50

export function resolveAuthorIncomeProtection({
  loyaltyReward,
  lifetimeEarningsUsd,
  at = new Date(),
} = {}) {
  if (!loyaltyReward) return { active: false, minimumSharePercent: 0 }
  const startsAt = Date.parse(loyaltyReward.started_at)
  const endsAt = Date.parse(loyaltyReward.ends_at)
  const now = at instanceof Date ? at.getTime() : Date.parse(at)
  if (!Number.isFinite(now) || !Number.isFinite(startsAt) ||
      !Number.isFinite(endsAt) || endsAt <= startsAt) {
    throw new Error('Invalid author loyalty reward dates')
  }
  if (now < endsAt) return { active: false, minimumSharePercent: 0 }
  if (!['number', 'string'].includes(typeof lifetimeEarningsUsd) ||
      String(lifetimeEarningsUsd).trim() === '' ||
      !Number.isFinite(Number(lifetimeEarningsUsd)) ||
      Number(lifetimeEarningsUsd) < 0) {
    throw new Error('Author lifetime earnings unavailable')
  }
  const active = Number(lifetimeEarningsUsd) < AUTHOR_INCOME_PROTECTION_LIMIT_USD
  return { active, minimumSharePercent: active ? AUTHOR_INCOME_PROTECTION_MIN_SHARE : 0 }
}

export function applyAuthorIncomeProtection(existingSharePercent, state) {
  if (!['number', 'string'].includes(typeof existingSharePercent) ||
      String(existingSharePercent).trim() === '' ||
      !Number.isFinite(Number(existingSharePercent)) ||
      Number(existingSharePercent) < 0 || Number(existingSharePercent) > 100) {
    throw new Error('Invalid existing author share')
  }
  return Math.max(Number(existingSharePercent), state?.active ? AUTHOR_INCOME_PROTECTION_MIN_SHARE : 0)
}
