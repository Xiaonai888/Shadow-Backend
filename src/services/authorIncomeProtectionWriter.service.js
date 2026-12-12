// Atomic accounting bridge. The original referral writer remains the authority
// for paid funding evidence and commission settlement. Never retry via another
// RPC after an uncertain result.
import { prepareReferralEarningRow } from './referralEpisodeAccounting.service.js'

const LEGACY_RPC = 'shadow_insert_protected_author_earnings_v1'
const REFERRAL_RPC = 'shadow_insert_protected_referral_earnings_v1'

function assertSupportedAccounting(env) {
  // Seller has its own funding contract and is not part of this release.
  if (env.SHADOW_SELLER_EPISODE_ACCOUNTING_READY === 'true') {
    throw new Error('INCOME_PROTECTION_SELLER_WRITER_NOT_VERIFIED')
  }
}

export function authorIncomeProtectionCutoff(env = process.env) {
  if (env.SHADOW_AUTHOR_INCOME_PROTECTION_READY !== 'true') return null
  assertSupportedAccounting(env)
  const value = env.SHADOW_AUTHOR_INCOME_PROTECTION_ENABLED_AT
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || Date.parse(value) > Date.now()) {
    throw new Error('INCOME_PROTECTION_INVALID_CUTOFF')
  }
  const normalized = new Date(value).toISOString()
  if (normalized !== (value.length === 20 ? value.replace('Z', '.000Z') : value)) {
    throw new Error('INCOME_PROTECTION_INVALID_CUTOFF')
  }
  return normalized
}

export async function insertProtectedAuthorEarnings(db, rows, cutoff, { env = process.env } = {}) {
  assertSupportedAccounting(env)
  if (!cutoff || !Array.isArray(rows) || rows.length > 500) {
    throw new Error('INCOME_PROTECTION_INVALID_BATCH')
  }
  if (!rows.length) return []
  const expected = new Set(rows.map(r => r?.unlock_transaction_id))
  if (expected.size !== rows.length || [...expected].some(id => typeof id !== 'string' || !id.trim())) {
    throw new Error('INCOME_PROTECTION_INVALID_KEYS')
  }
  const referral = env.SHADOW_REFERRAL_EPISODE_ACCOUNTING_READY === 'true'
  // Match the existing referral bridge's six-decimal PostgreSQL payout rules.
  // Never change purchase-time metadata, share, fee or commission on the client.
  const prepared = referral ? rows.map(prepareReferralEarningRow) : rows
  const { data, error } = await db.rpc(referral ? REFERRAL_RPC : LEGACY_RPC, {
    p_rows: prepared, p_enabled_at: cutoff,
  })
  if (error) throw error
  if (!Array.isArray(data) || data.length !== rows.length || data.some(r => !expected.delete(r?.unlock_transaction_id)) || expected.size) {
    throw new Error('INCOME_PROTECTION_INVALID_RESULT')
  }
  return data
}
