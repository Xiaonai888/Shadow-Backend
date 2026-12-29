// Daily Spin policy only. The production RPC must remain the sole authority
// for eligibility, reward selection, and wallet/voucher credit.
export const DAILY_SPIN_POLICY = Object.freeze({
  enabled: process.env.SHADOW_DAILY_SPIN_ENABLED === 'true', // Explicit opt-in only, after SQL and API verification.
  timeZone: 'Asia/Phnom_Penh',
  freeSpins: 1,
  maxDiamondUnlockSpins: 5,
  maxSpins: 6,
  rewardWeightTotal: 10_000,
  configVersion: 1,
})

const rewards = [
  { id: 'coin_50', type: 'coin', amount: 50, weight: 4500 },
  { id: 'coin_100', type: 'coin', amount: 100, weight: 3000 },
  { id: 'coin_200', type: 'coin', amount: 200, weight: 1500 },
  { id: 'coin_300', type: 'coin', amount: 300, weight: 500 },
  { id: 'coin_500', type: 'coin', amount: 500, weight: 200 },
  { id: 'coin_1000', type: 'coin', amount: 1000, weight: 50 },
  { id: 'coin_2000', type: 'coin', amount: 2000, weight: 9 },
  { id: 'coin_5000', type: 'coin', amount: 5000, weight: 1 },
  { id: 'voucher_1', type: 'voucher', amount: 1, weight: 200 },
  { id: 'voucher_2', type: 'voucher', amount: 2, weight: 40 },
]
export const DAILY_SPIN_REWARDS = Object.freeze(rewards.map(reward => Object.freeze({ ...reward })))

export function validateDailySpinPolicy(rewardTable = DAILY_SPIN_REWARDS) {
  if (!Array.isArray(rewardTable) || rewardTable.length !== 10) throw new Error('DAILY_SPIN_REWARD_TABLE_INVALID')
  const ids = new Set()
  let total = 0
  for (const reward of rewardTable) {
    if (!reward || typeof reward.id !== 'string' || ids.has(reward.id) ||
      !['coin', 'voucher'].includes(reward.type) || !Number.isSafeInteger(reward.amount) ||
      reward.amount <= 0 || !Number.isSafeInteger(reward.weight) || reward.weight <= 0) {
      throw new Error('DAILY_SPIN_REWARD_INVALID')
    }
    ids.add(reward.id)
    total += reward.weight
  }
  if (total !== DAILY_SPIN_POLICY.rewardWeightTotal) throw new Error('DAILY_SPIN_REWARD_WEIGHT_TOTAL_INVALID')
  return true
}

export function publicDailySpinPolicy() {
  return {
    time_zone: DAILY_SPIN_POLICY.timeZone,
    free_spins: DAILY_SPIN_POLICY.freeSpins,
    earned_spin_limit: DAILY_SPIN_POLICY.maxDiamondUnlockSpins,
    daily_spin_limit: DAILY_SPIN_POLICY.maxSpins,
    rewards: DAILY_SPIN_REWARDS.map(({ id, type, amount, weight }) => ({
      id, type, amount, probability_percent: weight / 100,
    })),
  }
}
validateDailySpinPolicy()
