// Read-only reward display for the existing authenticated overview.
// Never enable rewards, create grants, or change wallet balances here.
const TABLE = 'shadow_referral_reward_policy_v1'
const FIELDS = 'enabled,min_account_days,min_paid_unlocks,reader_coins,reader_vouchers,milestone_coins,milestone_vouchers'

function integer(value, min, max) {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  if (typeof value === 'string' && !/^\d+$/.test(value)) return null
  const n = Number(value)
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : null
}

export function normalizeReferralRewardDisplay(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row) || typeof row.enabled !== 'boolean') return null
  const min_account_days = integer(row.min_account_days, 0, 365)
  const min_paid_unlocks = integer(row.min_paid_unlocks, 1, 100)
  const reader_coins = integer(row.reader_coins, 0, 1000000000)
  const reader_vouchers = integer(row.reader_vouchers, 0, 1000000)
  const milestone_coins = integer(row.milestone_coins, 0, 1000000000)
  const milestone_vouchers = integer(row.milestone_vouchers, 0, 1000000)
  if ([min_account_days,min_paid_unlocks,reader_coins,reader_vouchers,milestone_coins,milestone_vouchers].some(n => n === null)) return null
  if (reader_coins + reader_vouchers === 0 || milestone_coins + milestone_vouchers === 0) return null
  return { enabled: row.enabled, min_account_days, min_paid_unlocks, reader_coins, reader_vouchers, milestone_coins, milestone_vouchers }
}

export async function loadReferralRewardDisplay(db) {
  try {
    if (typeof db?.from !== 'function') return null
    const { data, error } = await db.from(TABLE).select(FIELDS).eq('id', 1).maybeSingle()
    if (error) return null
    return normalizeReferralRewardDisplay(data)
  } catch {
    // Reward display failure must not hide the existing wallet or history.
    return null
  }
}

export async function attachReferralRewardDisplay(db, overview) {
  return { ...overview, reward_policy: await loadReferralRewardDisplay(db) }
}
