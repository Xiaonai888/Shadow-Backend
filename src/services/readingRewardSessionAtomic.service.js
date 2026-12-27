import { supabase } from '../config/supabase.js'

const MAX_REWARD_SECONDS = 1800
const MAX_SESSION_SECONDS = 30
const RPC_MISSING_RECHECK_MS = 5 * 60 * 1000
let rpcMissingUntil = 0

function clampSeconds(value, limit) {
  const seconds = Math.floor(Number(value || 0))
  return Number.isFinite(seconds)
    ? Math.min(limit, Math.max(0, seconds))
    : 0
}

async function legacyReadingRewardProgress({ userId, rewardDate, secondsToAdd, getOrCreateReadingReward }) {
  const reward = await getOrCreateReadingReward(userId)
  // Never write a different day's row if a heartbeat crosses local midnight.
  if (String(reward?.user_id) !== String(userId) ||
      String(reward?.reward_date).slice(0, 10) !== String(rewardDate)) {
    throw new Error('Invalid legacy reading reward date or owner')
  }
  const previous = clampSeconds(reward.active_seconds, MAX_REWARD_SECONDS)
  const added = Math.min(MAX_REWARD_SECONDS - previous, secondsToAdd)
  if (added <= 0) return { reward, secondsAdded: 0 }

  const { data, error } = await supabase
    .from('reader_reading_rewards')
    .update({ active_seconds: previous + added, updated_at: new Date().toISOString() })
    .eq('id', reward.id)
    .select('*')
    .single()

  if (error) throw error
  return { reward: data, secondsAdded: added }
}

export async function recordReadingRewardSession({ userId, rewardDate, seconds, getOrCreateReadingReward }) {
  const secondsToAdd = clampSeconds(seconds, MAX_SESSION_SECONDS)
  // Missing SQL RPC: avoid retrying a failing endpoint every heartbeat.
  if (Date.now() < rpcMissingUntil) {
    return legacyReadingRewardProgress({ userId, rewardDate, secondsToAdd, getOrCreateReadingReward })
  }

  const { data, error } = await supabase.rpc('record_reader_reading_reward_session', {
    p_user_id: userId,
    p_reward_date: rewardDate,
    p_seconds: secondsToAdd,
  })

  if (error) {
    if (!['PGRST202', '42883'].includes(String(error.code || ''))) throw error
    rpcMissingUntil = Date.now() + RPC_MISSING_RECHECK_MS
    console.warn('READING_REWARD_ATOMIC_RPC_MISSING', JSON.stringify({
      code: String(error.code || ''),
      retry_in_seconds: RPC_MISSING_RECHECK_MS / 1000,
    }))
    return legacyReadingRewardProgress({ userId, rewardDate, secondsToAdd, getOrCreateReadingReward })
  }

  rpcMissingUntil = 0
  const result = Array.isArray(data) ? data[0] : data
  const reward = result?.reward
  const secondsAdded = Number(result?.seconds_added)
  const activeSeconds = Number(reward?.active_seconds)

  if (!reward || String(reward.user_id) !== String(userId) ||
      String(reward.reward_date).slice(0, 10) !== String(rewardDate) ||
      !Number.isInteger(secondsAdded) || secondsAdded < 0 || secondsAdded > secondsToAdd ||
      !Number.isInteger(activeSeconds) || activeSeconds < 0 || activeSeconds > MAX_REWARD_SECONDS) {
    throw new Error('Invalid atomic reading reward response')
  }
  return { reward, secondsAdded }
}
