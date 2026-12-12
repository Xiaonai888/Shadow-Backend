// Atomic legacy accounting bridge. Disabled by default; never use a display cache.
const RPC = 'shadow_insert_protected_author_earnings_v1'
export function authorIncomeProtectionCutoff(env = process.env) {
  if (env.SHADOW_AUTHOR_INCOME_PROTECTION_READY !== 'true') return null
  if (env.SHADOW_REFERRAL_EPISODE_ACCOUNTING_READY === 'true' ||
      env.SHADOW_SELLER_EPISODE_ACCOUNTING_READY === 'true') {
    throw new Error('INCOME_PROTECTION_AFFILIATE_WRITER_NOT_VERIFIED')
  }
  const value = env.SHADOW_AUTHOR_INCOME_PROTECTION_ENABLED_AT
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || Date.parse(value) > Date.now()) {
    throw new Error('INCOME_PROTECTION_INVALID_CUTOFF')
  }
  return new Date(value).toISOString()
}
export async function insertProtectedAuthorEarnings(db, rows, cutoff) {
  if (!cutoff || !Array.isArray(rows) || rows.length > 500) throw new Error('INCOME_PROTECTION_INVALID_BATCH')
  if (!rows.length) return []
  const expected = new Set(rows.map(r => r?.unlock_transaction_id))
  if (expected.size !== rows.length || [...expected].some(id => typeof id !== 'string' || !id.trim())) {
    throw new Error('INCOME_PROTECTION_INVALID_KEYS')
  }
  const { data, error } = await db.rpc(RPC, { p_rows: rows, p_enabled_at: cutoff })
  if (error) throw error // never fall back after an uncertain commit
  if (!Array.isArray(data) || data.length !== rows.length || data.some(r => !expected.delete(r?.unlock_transaction_id)) || expected.size) {
    throw new Error('INCOME_PROTECTION_INVALID_RESULT')
  }
  return data
}
