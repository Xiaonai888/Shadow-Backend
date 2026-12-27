import { supabase } from '../config/supabase.js'

const MAX_REWARD_SECONDS = 1800
const MAX_SESSION_SECONDS = 30
const RPC_MISSING_RECHECK_MS = 5 * 60 * 1000
const LEGACY_RETRY_LIMIT = 3
let rpcMissingUntil = 0

function clampSeconds(value, limit) {
  const seconds = Math.floor(Number(value || 0))
  return Number.isFinite(seconds)
    ? Math.min(limit, Math.max(0, seconds))
    : 0
}

function assertRewardOwnerAndDate(reward, userId, rewardDate) {
  if (String(reward?.user_id) !== String(userId) ||
      String(reward?.reward_date).slice(0, 10) !== String(rewardDate)) {
    throw new Error('Invalid legacy reading reward date or owner')
  }
}

async function legacyReadingRewardProgress({ userId, rewardDate, secondsToAdd, getOrCreateReadingReward }) {
  // The legacy path is only used when the database function is unavailable.
  // A conditional update prevents a concurrent heartbeat overwriting a newer total.
  for (let attempt = 0; attempt < LEGACY_RETRY_LIMIT; attempt += 1) {
    const reward = await getOrCreateReadingReward(userId)
    assertRewardOwnerAndDate(reward, userId, rewardDate)
    const previous = clampSeconds(reward.active_seconds, MAX_REWARD_SECONDS)
    const added = Math.min(MAX_REWARD_SECONDS - previous, secondsToAdd)
    if (added <= 0) return { reward, secondsAdded: 0 }

    let query = supabase.from('reader_reading_rewards')
      .update({ active_seconds: previous + added, updated_at: new Date().toISOString() })
      .eq('id', reward.id)
      .eq('user_id', userId)
      .eq('reward_date', rewardDate)
    query = reward.active_seconds === null || reward.active_seconds === undefined
      ? query.is('active_seconds', null)
      : query.eq('active_seconds', reward.active_seconds)

    const { data, error } = await query.select('*').maybeSingle()
    if (error) throw error
    if (data) {
      assertRewardOwnerAndDate(data, userId, rewardDate)
      return { reward: data, secondsAdded: added }
    }
  }
  // Never claim that the seconds were recorded if another writer kept winning.
  throw new Error('Concurrent legacy reading reward update; retry request')
}

export async function recordReadingRewardSession({ userId, rewardDate, seconds, getOrCreateReadingReward }) {
  const secondsToAdd = clampSeconds(seconds, MAX_SESSION_SECONDS)
  if (Date.now() < rpcMissingUntil) {
    return legacyReadingRewardProgress({ userId, rewardDate, secondsToAdd, getOrCreateReadingReward })
  }

  const { data, error } = await supabase.rpc('record_reader_reading_reward_session', {
    p_user_id: userId,
    p_reward_date: rewardDate,
    p_seconds: secondsToAdd,
  })

  if (error) {
    const code = String(error.code || '')
    const message = String(error.message || '')
    // 42883 can also be caused by a different missing dependency *inside* an
    // existing function. Do not silently switch to non-RPC writes in that case.
    const functionMissing = code === 'PGRST202' ||
      (code === '42883' && message.includes('record_reader_reading_reward_session'))
    if (!functionMissing) throw error
    rpcMissingUntil = Date.now() + RPC_MISSING_RECHECK_MS
    console.warn('READING_REWARD_ATOMIC_RPC_MISSING', JSON.stringify({
      code,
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
