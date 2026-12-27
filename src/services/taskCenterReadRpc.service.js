import { supabase } from '../config/supabase.js'

const WEEKLY_TARGET = 100
const OVERVIEW_FIELDS = ['user', 'wallet', 'check_in', 'chest', 'reading_reward', 'daily_vote_claim']

function isRecord(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

export async function getTaskOverviewSnapshot({ userId, rewardDate }) {
  const { data, error } = await supabase.rpc('shadow_task_overview_snapshot_v1', {
    p_user_id: userId,
    p_reward_date: rewardDate,
  })
  if (error) throw error
  if (!isRecord(data) || !OVERVIEW_FIELDS.every(key => Object.hasOwn(data, key) && (data[key] === null || isRecord(data[key])))) {
    throw new Error('Invalid Task Center overview snapshot')
  }
  if (data.user && String(data.user.id) !== String(userId)) {
    throw new Error('Invalid Task Center reader')
  }
  for (const key of OVERVIEW_FIELDS.filter(key => key !== 'user')) {
    if (data[key] && String(data[key].user_id) !== String(userId)) {
      throw new Error('Invalid Task Center snapshot owner')
    }
  }
  for (const key of ['reading_reward', 'daily_vote_claim']) {
    if (data[key] && String(data[key].reward_date).slice(0, 10) !== String(rewardDate)) {
      throw new Error('Invalid Task Center snapshot date')
    }
  }
  return data
}

export async function recordTaskWeeklySession({ userId, storyId, episodeId, weekStart }) {
  const { data, error } = await supabase.rpc('shadow_task_weekly_session_v1', {
    p_user_id: userId,
    p_story_id: storyId,
    p_episode_id: episodeId,
    p_week_start: weekStart,
  })
  if (error) throw error
  if (data === null) return null
  const count = data?.episodes_read
  if (!isRecord(data) || !Number.isInteger(count) || count < 0 || count > WEEKLY_TARGET) {
    throw new Error('Invalid Weekly Reading session response')
  }
  const end = new Date(`${weekStart}T00:00:00.000Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(weekStart)) ||
      !Number.isFinite(end.getTime()) ||
      end.toISOString().slice(0, 10) !== String(weekStart)) {
    throw new Error('Invalid Weekly Reading week start')
  }
  end.setUTCDate(end.getUTCDate() + 6)
  const base = {
    title: 'Weekly Reading',
    week_start: weekStart,
    week_end: end.toISOString().slice(0, 10),
    episodes_read: count,
    target_episodes: WEEKLY_TARGET,
    progress_percent: Math.round(count / WEEKLY_TARGET * 100),
  }
  if (count === 0 || count % 10 !== 0) return { ...base, tracked: true }
  if (!Array.isArray(data.claims)) throw new Error('Invalid Weekly Reading claims response')
  const claims = new Map()
  for (const item of data.claims) {
    const milestone = item?.milestone
    if (!isRecord(item) || !Number.isInteger(milestone) ||
        milestone < 10 || milestone > WEEKLY_TARGET || milestone % 10 !== 0 ||
        milestone > count || claims.has(milestone)) {
      throw new Error('Invalid Weekly Reading claims response')
    }
    claims.set(milestone, item)
  }
  const milestones = Array.from({ length: 10 }, (_, index) => {
    const episodes = (index + 1) * 10
    const claim = claims.get(episodes)
    const completed = count >= episodes
    return {
      episodes,
      vouchers: 1,
      completed,
      claimed: Boolean(claim),
      auto_claimed: Boolean(claim?.auto_claimed),
      claimed_at: claim?.claimed_at || null,
      claimable: completed && !claim,
    }
  })
  return {
    ...base,
    premium_auto_claim: false,
    next_milestone: milestones.find(item => !item.claimed)?.episodes || WEEKLY_TARGET,
    milestones,
    completed: count >= WEEKLY_TARGET,
    all_rewards_claimed: milestones.every(item => item.claimed),
  }
}
