import { randomInt } from 'node:crypto'
import { DAILY_SPIN_REWARDS, DAILY_SPIN_POLICY, validateDailySpinPolicy } from './dailySpin.config.js'

// Internal use only: never expose this selection as a client-authoritative result.
export function drawDailySpinReward({ randomInteger = randomInt, rewards = DAILY_SPIN_REWARDS } = {}) {
  validateDailySpinPolicy(rewards)
  const ticket = randomInteger(DAILY_SPIN_POLICY.rewardWeightTotal)
  if (!Number.isSafeInteger(ticket) || ticket < 0 || ticket >= DAILY_SPIN_POLICY.rewardWeightTotal) {
    throw new RangeError('INVALID_DAILY_SPIN_RANDOM_TICKET')
  }
  let boundary = 0
  for (const reward of rewards) {
    boundary += reward.weight
    if (ticket < boundary) return Object.freeze({
      reward_id: reward.id,
      reward_type: reward.type,
      amount: reward.amount,
      policy_version: DAILY_SPIN_POLICY.configVersion,
    })
  }
  throw new Error('DAILY_SPIN_REWARD_UNREACHABLE')
}

export function expectedCoinCostPerSpin(rewards = DAILY_SPIN_REWARDS) {
  validateDailySpinPolicy(rewards)
  return rewards.reduce((total, reward) =>
    total + (reward.type === 'coin' ? reward.amount * reward.weight : 0), 0
  ) / DAILY_SPIN_POLICY.rewardWeightTotal
}
