import { resolveAuthorIncomeProtection, applyAuthorIncomeProtection } from './authorIncomeProtectionPolicy.service.js'
import {
  authorIncomeProtectionCutoff,
} from './authorIncomeProtectionWriter.service.js'

// Internal adapter for the joined loyalty/counter view. It does not fetch data.
// Reuse the same row already loaded by the revenue context or profile controller.
// Never pass a browser cache or current wallet balance here.
export const AUTHOR_INCOME_PROTECTION_CONTEXT_RELATION = 'author_income_protection_context_v1'
export const AUTHOR_INCOME_PROTECTION_CONTEXT_FIELDS = 'author_id,started_at,ends_at,share_percent,required_episodes,lifetime_earnings_usd,completed_at'

export function getIncomeProtectionState(row, at = new Date()) {
  if (!row) return resolveAuthorIncomeProtection({ loyaltyReward: null, at })
  const state = resolveAuthorIncomeProtection({ loyaltyReward: row, lifetimeEarningsUsd: row.lifetime_earnings_usd, at })
  if (row.completed_at != null) {
    if (!Number.isFinite(Date.parse(row.completed_at))) throw new Error('Invalid income protection completion timestamp')
    return { active: false, minimumSharePercent: 0 }
  }
  return state
}

export function protectExistingRevenueShare(existingSharePercent, row, at = new Date()) {
  const protection = getIncomeProtectionState(row, at)
  return { sharePercent: applyAuthorIncomeProtection(existingSharePercent, protection), protection }
}

// Explicit whitelist. UI receives status only, never earnings or dates.
export function publicIncomeProtectionState(row, at = new Date()) {
  return { active: getIncomeProtectionState(row, at).active }
}

export async function readPublicIncomeProtection(db, authorId) {
  try {
    const cutoff = authorIncomeProtectionCutoff()

    if (!cutoff || !authorId) {
      return { active: false }
    }

    const { data, error } = await db
      .from(AUTHOR_INCOME_PROTECTION_CONTEXT_RELATION)
      .select(AUTHOR_INCOME_PROTECTION_CONTEXT_FIELDS)
      .eq('author_id', authorId)
      .maybeSingle()

    if (error) throw error

    return publicIncomeProtectionState(data)
  } catch (error) {
    console.error('AUTHOR INCOME PROTECTION READ:', error)
    return null
  }
}
