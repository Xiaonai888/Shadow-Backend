import { supabase } from '../config/supabase.js'
import { ensureTaskCenterAutoRotation } from '../services/taskCenterAuto.service.js'
import { ensureTaskCenterInternationalAutoRotation } from '../services/taskCenterInternationalAuto.service.js'
import { getTaskOverviewSnapshot, recordTaskWeeklySession } from '../services/taskCenterReadRpc.service.js'
import { assertTaskOverviewCriticalReads } from '../services/taskCenterOverviewIntegrity.service.js'
import { getTaskCenterMissionMode, getReaderSessionMissionCatalog, recordReaderSmartAutoDelivery, invalidateReaderSmartAutoState } from '../services/taskCenterMissionCache.service.js'
import { markRequestDiagnostic } from '../services/trafficDiagnostic.service.js'
import { queueReadingRewardEvent } from '../services/readingRewardEventQueue.service.js'
import { getTaskCenterDailyStoryAssignment } from '../services/taskCenterDailyStoryAssignment.service.js'
import { recordReadingRewardSession } from '../services/readingRewardSessionAtomic.service.js'
import { getShadowReadEventReadingWindow, recordShadowReadEventReadingScore } from '../services/shadowReadEventReadingScore.service.js'


const DAILY_REWARDS = [
  { day: 1, gems: 50, coins: 50, vouchers: 0, story_cards: 0, gift: false },
  { day: 2, gems: 100, coins: 100, vouchers: 0, story_cards: 0, gift: false },
  { day: 3, gems: 150, coins: 150, vouchers: 0, story_cards: 0, gift: false },
  { day: 4, gems: 200, coins: 200, vouchers: 0, story_cards: 0, gift: false },
  { day: 5, gems: 250, coins: 250, vouchers: 0, story_cards: 0, gift: false },
  { day: 6, gems: 300, coins: 300, vouchers: 0, story_cards: 0, gift: false },
  { day: 7, gems: 0, coins: 0, vouchers: 1, story_cards: 0, gift: true },
]

const CHEST_COOLDOWN_MS = 4 * 60 * 60 * 1000
const CHEST_MAX_STORAGE = 2

const READING_REWARD_MILESTONES = [
  { seconds: 60, minutes: 1, coins: 5 },
  { seconds: 300, minutes: 5, coins: 5 },
  { seconds: 600, minutes: 10, coins: 10 },
  { seconds: 1200, minutes: 20, coins: 15 },
  { seconds: 1800, minutes: 30, coins: 15 },
]

const MAX_READING_REWARD_SECONDS = 1800
const MAX_READING_EVENT_SECONDS = 60
const MAX_MISSION_EVENT_SECONDS = 30

const readingSessionLocks = new Map()
const shadowReadEventScoreCache = new Map()
const completedDailyRewardCache = new Map()
const COMPLETED_DAILY_REWARD_TTL_MS = 60 * 1000
const COMPLETED_DAILY_REWARD_CACHE_LIMIT = 1000

async function getReadingSessionDailyReward(userId, rewardDate, seconds) {
  const key = `${userId}:${rewardDate}`
  const cached = completedDailyRewardCache.get(key)
  if (cached && cached.expiresAt > Date.now()) {
    return { reward: cached.reward, secondsAdded: 0, cacheHit: true }
  }

  completedDailyRewardCache.delete(key)
  const result = await recordReadingRewardSession({
    userId,
    rewardDate,
    seconds,
    getOrCreateReadingReward,
  })

  if (
    result.reward?.reward_date === rewardDate &&
    publicReadingReward(result.reward).done_today
  ) {
    if (completedDailyRewardCache.size >= COMPLETED_DAILY_REWARD_CACHE_LIMIT) {
      completedDailyRewardCache.delete(completedDailyRewardCache.keys().next().value)
    }
    completedDailyRewardCache.set(key, {
      reward: result.reward,
      expiresAt: Date.now() + COMPLETED_DAILY_REWARD_TTL_MS,
    })
  }

  return { ...result, cacheHit: false }
}

async function withReadingSessionLock(userId, callback) {
  const previous = readingSessionLocks.get(userId) || Promise.resolve()
  let releaseCurrent
 
  const current = new Promise((resolve) => {
    releaseCurrent = resolve
  })

  const queued = previous
    .catch(() => {})
    .then(() => current)

  readingSessionLocks.set(userId, queued)
  await previous.catch(() => {})

  try {
    return await callback()
  } finally {
    releaseCurrent()

    if (readingSessionLocks.get(userId) === queued) {
      readingSessionLocks.delete(userId)
    }
  }
}


function getUserId(req) {
  return req.user?.user_id || req.user?.id || null
}

const readerMissionAudienceCache = new Map()
const READER_AUDIENCE_TTL = 60 * 1000

async function getReaderMissionAudience(userId, fresh = false) {
  const cached = readerMissionAudienceCache.get(userId)

  if (!fresh && cached && cached.expiresAt > Date.now()) {
    return cached.audience
  }

  const { data, error } = await supabase
    .from('users')
    .select('story_language')
    .eq('id', userId)
    .maybeSingle()

  if (error) throw error
  if (!data) throw new Error('Reader not found')

  const audience =
    !data.story_language || data.story_language === 'km'
      ? 'khmer'
      : 'international'

  if (readerMissionAudienceCache.size >= 1000) {
    readerMissionAudienceCache.clear()
  }

  readerMissionAudienceCache.set(userId, {
    audience,
    storyLanguage: data.story_language || 'km',
    expiresAt: Date.now() + READER_AUDIENCE_TTL,
  })

  return audience
}

async function getReaderMissionCatalog(userId, { audience, allowSelection = false, cached = false } = {}) {
  const group = audience || await getReaderMissionAudience(userId)
  return getReaderSessionMissionCatalog({
    userId,
    audience: group,
    storyLanguage: readerMissionAudienceCache.get(userId)?.storyLanguage || 'km',
    allowSelection,
    cached,
  })
}

function smartAutoCurrentProgress(progress) {
  if (!progress?.updated_at) return null
  const updated = new Date(progress.updated_at)
  return Number.isFinite(updated.getTime()) && getPhnomPenhDateKey(updated) === getPhnomPenhDateKey() ? progress : null
}

async function getSmartAutoProgress(userId, mission) {
  const { data, error } = await supabase.from('reader_reading_mission_progress')
    .select('*').eq('user_id', userId).eq('mission_id', mission.id).maybeSingle()
  if (error) throw error
  return smartAutoCurrentProgress(data)
}

async function runSmartAutoMissionAction({ userId, mission, storyId = null, action, seconds = 0 }) {
  const { data, error } = await supabase.rpc('task_center_smart_auto_action_v1', {
    p_user_id: userId,
    p_mission_id: mission.id,
    p_story_id: storyId,
    p_action: action,
    p_seconds: seconds,
  })
  if (error) throw error
  if (!data || typeof data.ok !== 'boolean') throw new Error('Invalid Smart Auto action result')
  if (!data.ok || data.state_changed || action === 'claim') invalidateReaderSmartAutoState(userId)
  return data
}

function sendSmartAutoActionError(res, result, mission) {
  const status = [400, 404, 409, 410].includes(result.status) ? result.status : 409
  return res.status(status).json({ ok: false, message: result.message || 'Reading mission has changed', ...(result.progress ? { mission: publicReadingMissionProgress(mission, result.progress) } : {}) })
}

function getPhnomPenhDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Phnom_Penh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)

  const year = parts.find((part) => part.type === 'year')?.value
  const month = parts.find((part) => part.type === 'month')?.value
  const day = parts.find((part) => part.type === 'day')?.value

  return `${year}-${month}-${day}`
}

function addDays(dateKey, days) {
  const date = new Date(`${dateKey}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + days)

  return date.toISOString().slice(0, 10)
}

function isPremiumUser(user) {
  const role = String(user?.role || '').trim().toLowerCase()

  if (role === 'premium' || role === 'vip') return true
  if (!user?.is_premium) return false

  const expiresAt = user?.premium_expires_at
    ? new Date(user.premium_expires_at).getTime()
    : 0

  return Number.isFinite(expiresAt) && expiresAt > Date.now()
}

function cleanUuid(value) {
  const text = String(value || '').trim()

  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(text)
    ? text
    : null
}

function getRandomGiftCoins() {
  const chance = Math.random()

  if (chance < 0.55) return 500
  if (chance < 0.8) return 600
  if (chance < 0.95) return 800

  return 1000
}

function getRandomChestCoins() {
  const chance = Math.random()

  if (chance < 0.55) return 30
  if (chance < 0.85) return 50
  if (chance < 0.97) return 80

  return 100
}

function publicWallet(wallet) {
  const coinBalance = Number(wallet?.gem_balance || 0)

  return {
    diamond_balance: Number(wallet?.diamond_balance || 0),
    gem_balance: coinBalance,
    coin_balance: coinBalance,
    vote_balance: Number(wallet?.vote_balance || 0),
    voucher_balance: Number(wallet?.voucher_balance || 0),
  }
}

function publicCheckIn(row, isPremium = false) {
  const todayKey = getPhnomPenhDateKey()
  const yesterdayKey = addDays(todayKey, -1)
  const lastClaimDate = row?.last_claim_date || ''
  const lastCurrentDay = Number(row?.current_day || 0)
  const claimedToday = lastClaimDate === todayKey
  const activeStreak = lastClaimDate === todayKey || lastClaimDate === yesterdayKey
  const nextDay = activeStreak ? (lastCurrentDay % 7) + 1 : 1
  const currentDay = claimedToday ? lastCurrentDay || 1 : nextDay || 1

  return {
    streak_count: activeStreak ? currentDay : 0,
    current_day: currentDay,
    claimed_today: claimedToday,
    last_claim_date: lastClaimDate || null,
    next_claim_date: claimedToday ? addDays(todayKey, 1) : todayKey,
    premium_auto_claim: false,
    rewards: DAILY_REWARDS,
  }
}

function publicHistoryItem(item) {
  return {
    id: item.id,
    source_key: item.source_key,
    source_title: item.source_title,
    amount_gems: Number(item.amount_gems || 0),
    amount_coins: Number(item.amount_gems || 0),
    amount_diamonds: Number(item.amount_diamonds || 0),
    amount_vouchers: Number(item.amount_vouchers || 0),
    story_cards: Number(item.story_cards || 0),
    created_at: item.created_at,
  }
}

function publicRewardChest(row) {
  const now = new Date()
  const storedChests = Math.min(CHEST_MAX_STORAGE, Math.max(0, Number(row?.stored_chests || 0)))
  const lastRefillAt = row?.last_refill_at ? new Date(row.last_refill_at) : now

  if (storedChests >= CHEST_MAX_STORAGE) {
    return {
      available_chests: CHEST_MAX_STORAGE,
      max_chests: CHEST_MAX_STORAGE,
      is_full: true,
      next_chest_at: null,
      ms_until_next: 0,
      effective_last_refill_at: now.toISOString(),
    }
  }

  const elapsedMs = Math.max(0, now.getTime() - lastRefillAt.getTime())
  const gained = Math.floor(elapsedMs / CHEST_COOLDOWN_MS)
  const availableChests = Math.min(CHEST_MAX_STORAGE, storedChests + gained)

  let effectiveLastRefillMs = lastRefillAt.getTime()

  if (gained > 0) {
    effectiveLastRefillMs =
      availableChests >= CHEST_MAX_STORAGE
        ? now.getTime()
        : lastRefillAt.getTime() + gained * CHEST_COOLDOWN_MS
  }

  const isFull = availableChests >= CHEST_MAX_STORAGE
  const nextChestAt = isFull ? null : new Date(effectiveLastRefillMs + CHEST_COOLDOWN_MS)
  const msUntilNext = nextChestAt ? Math.max(0, nextChestAt.getTime() - now.getTime()) : 0

  return {
    available_chests: availableChests,
    max_chests: CHEST_MAX_STORAGE,
    is_full: isFull,
    next_chest_at: nextChestAt ? nextChestAt.toISOString() : null,
    ms_until_next: msUntilNext,
    effective_last_refill_at: new Date(effectiveLastRefillMs).toISOString(),
  }
}

function publicReadingReward(row) {
  const todayKey = getPhnomPenhDateKey()
  const activeSeconds = Math.min(MAX_READING_REWARD_SECONDS, Math.max(0, Number(row?.active_seconds || 0)))
  const claimedMilestones = Array.isArray(row?.claimed_milestones)
    ? row.claimed_milestones.map(Number)
    : []

  const milestones = READING_REWARD_MILESTONES.map((item) => {
    const claimed = claimedMilestones.includes(item.seconds)
    const completed = activeSeconds >= item.seconds

    return {
      ...item,
      completed,
      claimed,
      claimable: completed && !claimed,
    }
  })

  return {
    reward_date: row?.reward_date || todayKey,
    active_seconds: activeSeconds,
    active_minutes: Math.floor(activeSeconds / 60),
    target_seconds: MAX_READING_REWARD_SECONDS,
    target_minutes: 30,
    claimed_milestones: claimedMilestones,
    milestones,
    claimable_coins: milestones.filter((item) => item.claimable).reduce((sum, item) => sum + item.coins, 0),
    total_earned_coins: milestones.filter((item) => item.claimed).reduce((sum, item) => sum + item.coins, 0),
    done_today: activeSeconds >= MAX_READING_REWARD_SECONDS && milestones.every((item) => item.claimed),
  }
}

function getMissionTargetSeconds(mission) {
  return Math.max(60, Number(mission?.target_minutes || 1) * 60)
}

function missionMatchesStory(mission, storyId) {
  if (mission?.smart_auto) return Boolean(storyId && String(mission.smart_story_id) === String(storyId))
  const link = String(mission?.story_link || '').trim()
  const cleanStoryId = String(storyId || '').trim()

  if (!cleanStoryId) return false
  if (!link) return true

  return link.includes(cleanStoryId)
}

function publicReadingMissionProgress(mission, progressRow = null) {
  const targetSeconds = getMissionTargetSeconds(mission)
  const activeSeconds = Math.min(targetSeconds, Math.max(0, Number(progressRow?.active_seconds || 0)))
  const completed = Boolean(progressRow?.completed_at) || activeSeconds >= targetSeconds
  const claimed = Boolean(progressRow?.claimed_at)

  return {
    id: mission.id,
    is_active: Boolean(mission.is_active),
    title: mission.title,
    subtitle: mission.subtitle,
    reward_coins: Number(mission.reward_coins || 0),
    target_minutes: Number(mission.target_minutes || 1),
    target_seconds: targetSeconds,
    story_link: mission.story_link || '',
    button_text: mission.button_text || 'Go',
    sort_order: Number(mission.sort_order || 0),
    active_seconds: activeSeconds,
    active_minutes: Math.floor(activeSeconds / 60),
    progress_percent: targetSeconds > 0 ? Math.min(100, Math.round((activeSeconds / targetSeconds) * 100)) : 0,
    completed,
    claimed,
    claimable: completed && !claimed,
    completed_at: progressRow?.completed_at || null,
    claimed_at: progressRow?.claimed_at || null,
    ...(mission.smart_auto ? {
      smart_auto: true,
      smart_auto_expires_at: claimed ? null : (
        activeSeconds > 0 || completed
          ? mission.smart_auto_day_end
          : mission.smart_auto_window_end
      ),
    } : {}),
  }
}

async function getUserProfile(userId) {
  const { data, error } = await supabase
    .from('users')
    .select('id, role, is_premium, premium_expires_at')
    .eq('id', userId)
    .maybeSingle()

  if (error) throw error

  return data || null
}

async function getOrCreateWallet(userId) {
  const { data: existingWallet, error: existingError } = await supabase
    .from('user_wallets')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle()

  if (existingError) throw existingError
  if (existingWallet) return existingWallet

  const { data, error } = await supabase
    .from('user_wallets')
    .insert({
      user_id: userId,
      diamond_balance: 0,
      gem_balance: 0,
      voucher_balance: 0,
    })
    .select('*')
    .single()

  if (error) throw error

  return data
}

async function getCheckInRow(userId) {
  const { data, error } = await supabase
    .from('reader_checkins')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle()

  if (error) throw error

  return data || null
}

async function getOrCreateRewardChest(userId) {
  const { data: existingChest, error: existingError } = await supabase
    .from('reader_reward_chests')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle()

  if (existingError) throw existingError
  if (existingChest) return existingChest

  const now = new Date().toISOString()

  const { data, error } = await supabase
    .from('reader_reward_chests')
    .insert({
      user_id: userId,
      stored_chests: 0,
      last_refill_at: now,
      updated_at: now,
    })
    .select('*')
    .single()

  if (error) throw error

  return data
}

async function getOrCreateReadingReward(userId) {
  const todayKey = getPhnomPenhDateKey()

  const { data: existingReward, error: existingError } = await supabase
    .from('reader_reading_rewards')
    .select('*')
    .eq('user_id', userId)
    .eq('reward_date', todayKey)
    .maybeSingle()

  if (existingError) throw existingError
  if (existingReward) return existingReward

  const now = new Date().toISOString()

  const { data, error } = await supabase
    .from('reader_reading_rewards')
    .insert({
      user_id: userId,
      reward_date: todayKey,
      active_seconds: 0,
      claimed_milestones: [],
      updated_at: now,
    })
    .select('*')
    .single()

  if (error) throw error

  return data
}

async function getActiveReadingMission(missionId, audience, userId) {
  if (await getTaskCenterMissionMode(audience) === 'smart_auto') {
    const { missions } = await getReaderMissionCatalog(userId, { audience })
    return missions.find(mission => String(mission.id) === missionId) || null
  }
  const { data, error } = await supabase
    .from('task_center_reading_missions')
    .select('*')
    .eq('id', missionId)
    .eq('audience', audience)
    .eq('is_active', true)
    .maybeSingle()

  if (error) throw error

  return data || null
}

async function getOrCreateReadingMissionProgress(
  userId,
  mission,
  storyId = null,
  prefetchedProgress = undefined
) {
  const todayKey = getPhnomPenhDateKey()

  const { data: existingProgress, error: existingError } =
    prefetchedProgress === undefined
      ? await supabase
          .from('reader_reading_mission_progress')
          .select('*')
          .eq('user_id', userId)
          .eq('mission_id', mission.id)
          .maybeSingle()
      : { data: prefetchedProgress, error: null }

  if (existingError) throw existingError

  if (existingProgress) {
    const updatedDate = existingProgress.updated_at
      ? new Date(existingProgress.updated_at)
      : null

    const progressDate =
      updatedDate && !Number.isNaN(updatedDate.getTime())
        ? getPhnomPenhDateKey(updatedDate)
        : ''

    if (progressDate === todayKey) {
      return existingProgress
    }

    const now = new Date().toISOString()

    const { data: resetProgress, error: resetError } = await supabase
      .from('reader_reading_mission_progress')
      .update({
        story_id: storyId || null,
        active_seconds: 0,
        completed_at: null,
        claimed_at: null,
        updated_at: now,
      })
      .eq('id', existingProgress.id)
      .select('*')
      .single()

    if (resetError) throw resetError

    return resetProgress
  }

  const now = new Date().toISOString()

  const { data, error } = await supabase
    .from('reader_reading_mission_progress')
    .insert({
      user_id: userId,
      mission_id: mission.id,
      story_id: storyId || null,
      active_seconds: 0,
      completed_at: null,
      claimed_at: null,
      created_at: now,
      updated_at: now,
    })
    .select('*')
    .single()

  if (error) throw error

  return data
}

async function getReaderReadingMissions(userId, allowSelection = false) {
  const catalog = await getReaderMissionCatalog(userId, { allowSelection })
  const missionList = catalog.missions || []
  const smartAuto = catalog.mode === 'smart_auto'
  const withRequiredCount = (list) => {
    if (smartAuto) {
      Object.defineProperty(list, 'requiredCount', { value: catalog.requiredCount })
      if (catalog.delivery) Object.defineProperty(list, 'smartAutoDelivery', { value: catalog.delivery })
    }
    return list
  }
  if (missionList.length === 0) return withRequiredCount([])

  const missionIds = missionList.map(mission => String(mission.id))
const reuseProgress = smartAuto && Array.isArray(catalog.progressRows)

const { data: progressRows, error } = reuseProgress
  ? { data: catalog.progressRows.filter(row => missionIds.includes(String(row.mission_id))), error: null }
  : await supabase.from('reader_reading_mission_progress').select('*').eq('user_id', userId).in('mission_id', missionIds)

markRequestDiagnostic({ task_mission_progress_source: reuseProgress ? 'reused' : 'database' })

  if (error) throw error

  const progressByMission = new Map()

  for (const row of progressRows || []) {
    const missionId = String(row.mission_id)

    if (progressByMission.has(missionId)) {
      throw new Error('Duplicate reading mission progress')
    }

    progressByMission.set(missionId, row)
  }

  if (smartAuto) {
    return withRequiredCount(missionList.map(mission => publicReadingMissionProgress(mission, smartAutoCurrentProgress(progressByMission.get(String(mission.id))))))
  }

  // Reading mission lists are read-only.
  // Progress creation/reset remains in the existing write path.
  return missionList.map((mission) => {
    const progress =
      progressByMission.get(String(mission.id)) || null

    const updated = progress?.updated_at
      ? new Date(progress.updated_at)
      : null

    const isToday =
      updated &&
      !Number.isNaN(updated.getTime()) &&
      getPhnomPenhDateKey(updated) === getPhnomPenhDateKey()

    return publicReadingMissionProgress(
      mission,
      isToday ? progress : null
    )
  })
}

function recordSmartAutoAfterResponse(res, userId, missions) {
  if (!missions?.smartAutoDelivery || typeof res.once !== 'function') return
  res.once('finish', () => {
    if (res.statusCode === 200) {
      void recordReaderSmartAutoDelivery(userId, missions.smartAutoDelivery).catch(error => {
        console.error('TASK_CENTER_SMART_AUTO_DELIVERY_ERROR:', String(error?.code || error?.message || 'UNKNOWN').slice(0, 160))
      })
    }
  })
}

function buildDailyVoteRewardState({
  user,
  wallet,
  checkInRow,
  readingRewardRow,
  readingMissions,
  claimRow,
  rewardDate = getPhnomPenhDateKey(),
}) {
  const isPremium = isPremiumUser(user)
  const checkInCompleted = publicCheckIn(checkInRow, isPremium).claimed_today
  const readingReward = publicReadingReward(readingRewardRow)
  const missionList = Array.isArray(readingMissions) ? readingMissions : []

  const completedReadingMissions = missionList.filter(
    (mission) => mission.completed
  ).length

  const dailyReadingCompleted =
    Number(readingReward.active_seconds || 0) >=
    Number(readingReward.target_seconds || 1800)

  const totalMissions = Math.max(missionList.length, Number(missionList.requiredCount) || 0) + 2

  const completedMissions =
    Number(checkInCompleted) +
    completedReadingMissions +
    Number(dailyReadingCompleted)

  const claimed = Boolean(claimRow)
  const rewardVotes = isPremium ? 2 : 1

  return {
    reward_date: rewardDate,
    completed_missions: completedMissions,
    total_missions: totalMissions,
    completed: completedMissions >= totalMissions,
    claimed,
    claimable: completedMissions >= totalMissions && !claimed,
    reward_votes: rewardVotes,
    is_premium: isPremium,
    premium_multiplier: isPremium ? 2 : 1,
    vote_balance: Number(wallet?.vote_balance || 0),
  }
}

async function getDailyVoteRewardState(userId) {
  const todayKey = getPhnomPenhDateKey()

  const [snapshot, readingMissions] = await Promise.all([
    getTaskOverviewSnapshot({
      userId,
      rewardDate: todayKey,
    }),
    getReaderReadingMissions(userId),
  ])

  if (!snapshot.user) {
    throw new Error('Reader not found')
  }

  const wallet =
    snapshot.wallet || await getOrCreateWallet(userId)

  return buildDailyVoteRewardState({
    user: snapshot.user,
    wallet,
    checkInRow: snapshot.check_in,
    readingRewardRow: snapshot.reading_reward,
    readingMissions,
    claimRow: snapshot.daily_vote_claim,
    rewardDate: todayKey,
  })
}


export async function getTaskOverview(req, res) {
  try {
    const userId = getUserId(req)

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'User is required',
      })
    }

      try {
      const audience = await getReaderMissionAudience(userId)

      if (await getTaskCenterMissionMode(audience) !== 'smart_auto') {
        if (audience === 'international') {
          await ensureTaskCenterInternationalAutoRotation()
        } else {
          await ensureTaskCenterAutoRotation()
        }
      }
    } catch (error) {
      console.error('TASK CENTER AUTO CATCH-UP ERROR:', error)
    }

    const todayKey = getPhnomPenhDateKey()

    const snapshotPromise = getTaskOverviewSnapshot({
      userId,
      rewardDate: todayKey,
    }).catch((error) => {
      markRequestDiagnostic({
        task_overview_rpc: 'fallback',
        task_overview_rpc_error: String(error?.code || 'UNKNOWN'),
      })
      return null
    })

    const [
      userResult,
      walletResult,
      checkInResult,
      rewardChestResult,
      readingRewardResult,
      readingMissionsResult,
      claimResult,
      dailyStoryAssignmentResult,
    ] = await Promise.allSettled([
      snapshotPromise.then(snapshot =>
        snapshot ? snapshot.user : getUserProfile(userId)
      ),
      snapshotPromise.then(snapshot =>
        snapshot?.wallet || getOrCreateWallet(userId)
      ),
      snapshotPromise.then(snapshot =>
        snapshot ? snapshot.check_in : getCheckInRow(userId)
      ),
      snapshotPromise.then(snapshot =>
        snapshot?.chest || getOrCreateRewardChest(userId)
      ),
            snapshotPromise.then(async snapshot => {
        if (snapshot) {
          return snapshot.reading_reward || null
        }

        const { data, error } = await supabase
          .from('reader_reading_rewards')
          .select('*')
          .eq('user_id', userId)
          .eq('reward_date', todayKey)
          .maybeSingle()

        if (error) throw error

        return data || null
      }),
      getReaderReadingMissions(userId, true),
      snapshotPromise.then(snapshot =>
        snapshot
          ? { data: snapshot.daily_vote_claim, error: null }
          : supabase
              .from('reader_daily_vote_rewards')
              .select('*')
              .eq('user_id', userId)
              .eq('reward_date', todayKey)
              .maybeSingle()
      ),
      getTaskCenterDailyStoryAssignment(),
    ])

    // Failed required reads must never become a cacheable successful zero balance.
    try {
      assertTaskOverviewCriticalReads({
        user: userResult,
        wallet: walletResult,
        check_in: checkInResult,
        chest: rewardChestResult,
        reading_reward: readingRewardResult,
        daily_vote_claim: claimResult,
      })
    } catch (error) {
      // Standard marker fields are consumed by the existing System Control evidence.
      markRequestDiagnostic({
        feature: 'task_center_overview',
        stage: `task_overview_${error.stage || 'unknown'}`,
        error_code: error.code || 'TASK_OVERVIEW_REQUIRED_READ_FAILED',
        task_overview_integrity: 'required_read_failed',
        task_overview_failed_stage: error.stage || 'unknown',
      })
      throw error
    }

    const user =
      userResult.status === 'fulfilled' ? userResult.value : null

    const isPremium = isPremiumUser(user)

    const wallet =
      walletResult.status === 'fulfilled' ? walletResult.value : null

    const checkInRow =
      checkInResult.status === 'fulfilled' ? checkInResult.value : null

    const rewardChest =
      rewardChestResult.status === 'fulfilled'
        ? rewardChestResult.value
        : null

    const readingRewardRow =
      readingRewardResult.status === 'fulfilled'
        ? readingRewardResult.value
        : null

    if (readingMissionsResult.status === 'rejected') {
      markRequestDiagnostic({
        task_overview_failed_stage: 'reading_missions',
      })
      throw readingMissionsResult.reason
    }

    const readingMissions =
      readingMissionsResult.status === 'fulfilled'
        ? readingMissionsResult.value
        : []

    const claimRow =
      claimResult.status === 'fulfilled' &&
      !claimResult.value?.error
        ? claimResult.value?.data || null
        : null

    const dailyStoryAssignment =
      dailyStoryAssignmentResult.status === 'fulfilled'
        ? dailyStoryAssignmentResult.value
        : null

    const dailyVoteReward = buildDailyVoteRewardState({
      user,
      wallet,
      checkInRow,
      readingRewardRow,
      readingMissions,
      claimRow,
      rewardDate: todayKey,
    })

    recordSmartAutoAfterResponse(res, userId, readingMissions)
    return res.status(200).json({
      ok: true,
      wallet: publicWallet(wallet),
      check_in: publicCheckIn(checkInRow, isPremium),
      chest: publicRewardChest(rewardChest),
      reading_reward: publicReadingReward(readingRewardRow),
      missions: readingMissions,
      daily_vote_reward: dailyVoteReward,
      daily_story_assignment: dailyStoryAssignment,
    })
  } catch (error) {
    console.error('GET TASK OVERVIEW ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to load task overview',
      error: error.message,
    })
  }
}


async function claimCheckInReward(
  userId,
  sourceKey = 'daily_bonus',
  isPremium = false
) {
  const todayKey = getPhnomPenhDateKey()
  const yesterdayKey = addDays(todayKey, -1)
  const [wallet, existingCheckIn] = await Promise.all([
    getOrCreateWallet(userId),
    getCheckInRow(userId),
  ])

  if (existingCheckIn?.last_claim_date === todayKey) {
    return {
      already_claimed: true,
      wallet,
      check_in: existingCheckIn,
      reward: null,
      history_item: null,
    }
  }

  const continueStreak = existingCheckIn?.last_claim_date === yesterdayKey
  const previousDay = Number(existingCheckIn?.current_day || 0)
  const currentDay = continueStreak ? (previousDay % 7) + 1 : 1
  const nextStreak = currentDay
  const reward = DAILY_REWARDS.find((item) => item.day === currentDay) || DAILY_REWARDS[0]
  const now = new Date().toISOString()
  const isGiftReward = Boolean(reward.gift || Number(reward.vouchers || 0) > 0)
  const rewardCoins = isGiftReward ? getRandomGiftCoins() : Number(reward.coins || reward.gems || 0)
  const rewardVouchers = isGiftReward ? 1 : Number(reward.vouchers || 0)
  const rewardDiamonds = isPremium ? 1 : 0

  const { data: savedCheckIn, error: checkInError } = await supabase
    .from('reader_checkins')
    .upsert(
      {
        user_id: userId,
        streak_count: nextStreak,
        current_day: currentDay,
        last_claim_date: todayKey,
        total_claims: Number(existingCheckIn?.total_claims || 0) + 1,
        updated_at: now,
      },
      {
        onConflict: 'user_id',
      }
    )
    .select('*')
    .single()

  if (checkInError) throw checkInError

  const nextGemBalance = Number(wallet.gem_balance || 0) + rewardCoins
  const nextVoucherBalance = Number(wallet.voucher_balance || 0) + rewardVouchers
  const nextDiamondBalance = Number(wallet.diamond_balance || 0) + rewardDiamonds

  const { data: updatedWallet, error: walletError } = await supabase
    .from('user_wallets')
    .update({
      gem_balance: nextGemBalance,
      voucher_balance: nextVoucherBalance,
      diamond_balance: nextDiamondBalance,
      updated_at: now,
    })
    .eq('user_id', userId)
    .select('*')
    .single()

  if (walletError) throw walletError

  const claimedReward = {
    ...reward,
    gems: rewardCoins,
    coins: rewardCoins,
    vouchers: rewardVouchers,
    diamonds: rewardDiamonds,
    story_cards: 0,
    gift: isGiftReward,
  }

  const { data: historyItem, error: historyError } = await supabase
    .from('reader_reward_history')
    .insert({
      user_id: userId,
      source_key: sourceKey,
      source_title: isGiftReward
        ? 'Daily Gift'
        : 'Daily Check-in',
      amount_gems: rewardCoins,
      amount_diamonds: rewardDiamonds,
      amount_vouchers: rewardVouchers,
      story_cards: 0,
      metadata: {
        day: currentDay,
        streak_count: nextStreak,
        gift: isGiftReward,
        coins: rewardCoins,
        diamonds: rewardDiamonds,
        vouchers: rewardVouchers,
      },
    })
    .select('*')
    .single()

  if (historyError) throw historyError

  return {
    already_claimed: false,
    wallet: updatedWallet,
    check_in: savedCheckIn,
    reward: claimedReward,
    history_item: historyItem,
  }
}

export async function getTaskCheckIn(req, res) {
  try {
    const userId = getUserId(req)
    if (!userId) return res.status(401).json({ ok: false, message: 'User is required' })

    const { data, error } = await supabase.rpc('get_task_checkin_snapshot', { p_user_id: userId })
    let user, wallet, checkInRow
    if (error || !data || !data.user) {
      ;[user, wallet, checkInRow] = await Promise.all([
        getUserProfile(userId),
        getOrCreateWallet(userId),
        getCheckInRow(userId),
      ])
    } else {
      user = data.user
      wallet = data.wallet || await getOrCreateWallet(userId)
      checkInRow = data.check_in || null
    }

    return res.status(200).json({
      ok: true,
      wallet: publicWallet(wallet),
      check_in: publicCheckIn(checkInRow, isPremiumUser(user)),
    })
  } catch (error) {
    console.error('GET TASK CHECK IN ERROR:', error)
    return res.status(500).json({
      ok: false,
      message: 'Failed to load check-in',
      error: error.message,
    })
  }
}

export async function claimTaskCheckIn(req, res) {
  try {
    const userId = getUserId(req)

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'User is required' })
    }

    const user = await getUserProfile(userId)
    const isPremium = isPremiumUser(user)
    const result = await claimCheckInReward(userId, 'daily_bonus', isPremium)

    return res.status(200).json({
      ok: true,
      already_claimed: result.already_claimed,
      wallet: publicWallet(result.wallet),
      check_in: publicCheckIn(result.check_in, isPremium),
      reward: result.reward,
      history_item: result.history_item ? publicHistoryItem(result.history_item) : null,
      message: result.already_claimed
        ? 'Already claimed today'
        : result.reward?.gift
          ? 'Daily gift claimed'
          : 'Daily check-in claimed',
    })
  } catch (error) {
    console.error('CLAIM TASK CHECK IN ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to claim check-in',
      error: error.message,
    })
  }
}

export async function getRewardChest(req, res) {
  try {
    const userId = getUserId(req)

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'User is required' })
    }

    const chest = await getOrCreateRewardChest(userId)

    return res.status(200).json({
      ok: true,
      chest: publicRewardChest(chest),
    })
  } catch (error) {
    console.error('GET REWARD CHEST ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to load reward chest',
      error: error.message,
    })
  }
}

export async function claimRewardChest(req, res) {
  try {
    const userId = getUserId(req)

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'User is required' })
    }

    const chest = await getOrCreateRewardChest(userId)
    const chestStatus = publicRewardChest(chest)

    if (Number(chestStatus.available_chests || 0) < 1) {
      return res.status(400).json({
        ok: false,
        message: 'Chest is not ready yet',
        chest: chestStatus,
      })
    }

    const now = new Date().toISOString()
    const rewardCoins = getRandomChestCoins()
    const remainingChests = Math.max(0, Number(chestStatus.available_chests || 0) - 1)
    const nextLastRefillAt = chestStatus.is_full ? now : chestStatus.effective_last_refill_at || now

    const wallet = await getOrCreateWallet(userId)
    const nextCoinBalance = Number(wallet.gem_balance || 0) + rewardCoins

    const { data: updatedWallet, error: walletError } = await supabase
      .from('user_wallets')
      .update({
        gem_balance: nextCoinBalance,
        updated_at: now,
      })
      .eq('user_id', userId)
      .select('*')
      .single()

    if (walletError) throw walletError

    const { data: updatedChest, error: chestError } = await supabase
      .from('reader_reward_chests')
      .update({
        stored_chests: remainingChests,
        last_refill_at: nextLastRefillAt,
        updated_at: now,
      })
      .eq('user_id', userId)
      .select('*')
      .single()

    if (chestError) throw chestError

    const { data: historyItem, error: historyError } = await supabase
      .from('reader_reward_history')
      .insert({
        user_id: userId,
        source_key: 'reward_chest',
        source_title: 'Reward Chest',
        amount_gems: rewardCoins,
        amount_vouchers: 0,
        story_cards: 0,
        metadata: {
          coins: rewardCoins,
          chest_cooldown_hours: 4,
          remaining_chests: remainingChests,
        },
      })
      .select('*')
      .single()

    if (historyError) throw historyError

    return res.status(200).json({
      ok: true,
      wallet: publicWallet(updatedWallet),
      chest: publicRewardChest(updatedChest),
      reward: {
        coins: rewardCoins,
        gems: rewardCoins,
      },
      history_item: historyItem ? publicHistoryItem(historyItem) : null,
      message: 'Reward chest claimed',
    })
  } catch (error) {
    console.error('CLAIM REWARD CHEST ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to claim reward chest',
      error: error.message,
    })
  }
}

export async function getReadingReward(req, res) {
  try {
    const userId = getUserId(req)

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'User is required' })
    }

        const { data: reward, error } = await supabase
      .from('reader_reading_rewards')
      .select('*')
      .eq('user_id', userId)
      .eq('reward_date', getPhnomPenhDateKey())
      .maybeSingle()

    if (error) throw error

    return res.status(200).json({
      ok: true,
      reading_reward: publicReadingReward(reward),
    })
  } catch (error) {
    console.error('GET READING REWARD ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to load reading reward',
      error: error.message,
    })
  }
}

export async function trackReadingRewardProgress(req, res) {
  try {
    const userId = getUserId(req)

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'User is required' })
    }

    const reward = await getOrCreateReadingReward(userId)
    const currentSeconds = Math.min(MAX_READING_REWARD_SECONDS, Math.max(0, Number(reward.active_seconds || 0)))
    const requestedSeconds = Math.floor(Number(req.body?.seconds || req.body?.seconds_added || 0))
    const secondsToAdd = Math.min(MAX_READING_EVENT_SECONDS, Math.max(0, requestedSeconds))
    const nextSeconds = Math.min(MAX_READING_REWARD_SECONDS, currentSeconds + secondsToAdd)
    const actualSecondsAdded = Math.max(0, nextSeconds - currentSeconds)
    const now = new Date().toISOString()

    let updatedReward = reward

    if (actualSecondsAdded > 0) {
      const { data, error } = await supabase
        .from('reader_reading_rewards')
        .update({
          active_seconds: nextSeconds,
          updated_at: now,
        })
        .eq('id', reward.id)
        .select('*')
        .single()

      if (error) throw error
      updatedReward = data

      queueReadingRewardEvent({
        user_id: userId,
        reward_date: reward.reward_date,
        story_id: cleanUuid(req.body?.story_id),
        episode_id: cleanUuid(req.body?.episode_id),
        seconds_added: actualSecondsAdded,
        active_seconds_after: nextSeconds,
        event_type: 'heartbeat',
      })
    }

    return res.status(200).json({
      ok: true,
      reading_reward: publicReadingReward(updatedReward),
    })
  } catch (error) {
    console.error('TRACK READING REWARD ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to track reading reward',
      error: error.message,
    })
  }
}

export async function claimReadingReward(req, res) {
  try {
    const userId = getUserId(req)

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'User is required' })
    }

    const reward = await getOrCreateReadingReward(userId)
    const publicReward = publicReadingReward(reward)
    const claimableMilestones = publicReward.milestones.filter((item) => item.claimable)
    const rewardCoins = claimableMilestones.reduce((sum, item) => sum + item.coins, 0)

    if (rewardCoins <= 0) {
      return res.status(400).json({
        ok: false,
        message: 'No reading reward available to claim',
        reading_reward: publicReward,
      })
    }

    const wallet = await getOrCreateWallet(userId)
    const now = new Date().toISOString()
    const nextClaimedMilestones = [
      ...new Set([
        ...publicReward.claimed_milestones,
        ...claimableMilestones.map((item) => item.seconds),
      ]),
    ].sort((a, b) => a - b)

    const { data: updatedReward, error: rewardError } = await supabase
      .from('reader_reading_rewards')
      .update({
        claimed_milestones: nextClaimedMilestones,
        updated_at: now,
      })
      .eq('id', reward.id)
      .select('*')
      .single()

    if (rewardError) throw rewardError

    const { data: updatedWallet, error: walletError } = await supabase
      .from('user_wallets')
      .update({
        gem_balance: Number(wallet.gem_balance || 0) + rewardCoins,
        updated_at: now,
      })
      .eq('user_id', userId)
      .select('*')
      .single()

    if (walletError) throw walletError

    const { data: historyItem, error: historyError } = await supabase
      .from('reader_reward_history')
      .insert({
        user_id: userId,
        source_key: 'reading_time_bonus',
        source_title: 'Read & Earn',
        amount_gems: rewardCoins,
        amount_vouchers: 0,
        story_cards: 0,
        metadata: {
          coins: rewardCoins,
          active_seconds: publicReward.active_seconds,
          claimed_milestones: claimableMilestones.map((item) => item.minutes),
        },
      })
      .select('*')
      .single()

    if (historyError) throw historyError

    return res.status(200).json({
      ok: true,
      wallet: publicWallet(updatedWallet),
      reading_reward: publicReadingReward(updatedReward),
      reward: {
        coins: rewardCoins,
        gems: rewardCoins,
      },
      history_item: historyItem ? publicHistoryItem(historyItem) : null,
      message: 'Reading reward claimed',
    })
  } catch (error) {
    console.error('CLAIM READING REWARD ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to claim reading reward',
      error: error.message,
    })
  }
}

export async function getReadingMissions(req, res) {
  try {
    const userId = getUserId(req)

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'User is required' })
    }

        try {
      const audience = await getReaderMissionAudience(userId)

      if (await getTaskCenterMissionMode(audience) !== 'smart_auto') {
        if (audience === 'international') {
          await ensureTaskCenterInternationalAutoRotation()
        } else {
          await ensureTaskCenterAutoRotation()
        }
      }
    } catch (error) {
      console.error('TASK CENTER AUTO CATCH-UP ERROR:', error)
    }

    const missions = await getReaderReadingMissions(userId, true)
    recordSmartAutoAfterResponse(res, userId, missions)

    return res.status(200).json({
      ok: true,
      missions,
    })
  } catch (error) {
    console.error('GET READING MISSIONS ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to load reading missions',
      error: error.message,
    })
  }
}

export async function getReadingMission(req, res) {
  try {
    const userId = getUserId(req)
    const missionId = String(req.params.missionId || '').trim()

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'User is required' })
    }

    const audience = await getReaderMissionAudience(userId, true)
    const mission = await getActiveReadingMission(missionId, audience, userId)

    if (!mission) {
      return res.status(404).json({ ok: false, message: 'Reading mission not found' })
    }

        const progress = await getSmartAutoProgress(
      userId,
      mission
    )

    return res.status(200).json({
      ok: true,
      mission: publicReadingMissionProgress(mission, progress),
    })
  } catch (error) {
    console.error('GET READING MISSION ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to load reading mission',
      error: error.message,
    })
  }
}

export async function trackReadingMissionProgress(req, res) {
  try {
    const userId = getUserId(req)
    const missionId = String(req.params.missionId || '').trim()
    const storyId = cleanUuid(req.body?.story_id)
    const requestedSeconds = Math.floor(Number(req.body?.seconds || req.body?.seconds_added || 0))
    const secondsToAdd = Math.min(MAX_MISSION_EVENT_SECONDS, Math.max(0, requestedSeconds))

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'User is required' })
    }

    const audience = await getReaderMissionAudience(userId, true)
    const mission = await getActiveReadingMission(missionId, audience, userId)

    if (!mission) {
      return res.status(404).json({ ok: false, message: 'Reading mission not found' })
    }

    if (!missionMatchesStory(mission, storyId)) {
      return res.status(400).json({
        ok: false,
        message: 'This story does not match the reading mission',
      })
    }

    if (mission.smart_auto) {
      if (!Number.isInteger(secondsToAdd) || secondsToAdd < 1) return res.status(400).json({ ok: false, message: 'Reading seconds must be greater than zero' })
      const result = await runSmartAutoMissionAction({ userId, mission, storyId, action: 'track', seconds: secondsToAdd })
      if (!result.ok) return sendSmartAutoActionError(res, result, mission)
      return res.status(200).json({ ok: true, mission: publicReadingMissionProgress(mission, result.progress) })
    }
    const progress = await getOrCreateReadingMissionProgress(userId, mission, storyId)
    const targetSeconds = getMissionTargetSeconds(mission)
    const currentSeconds = Math.min(targetSeconds, Math.max(0, Number(progress.active_seconds || 0)))
    const nextSeconds = Math.min(targetSeconds, currentSeconds + secondsToAdd)
    const actualSecondsAdded = Math.max(0, nextSeconds - currentSeconds)
    const now = new Date().toISOString()
    const completedAt = progress.completed_at || (nextSeconds >= targetSeconds ? now : null)

    let updatedProgress = progress

    if (actualSecondsAdded > 0) {
      const { data, error } = await supabase
        .from('reader_reading_mission_progress')
        .update({
          story_id: storyId,
          active_seconds: nextSeconds,
          completed_at: completedAt,
          updated_at: now,
        })
        .eq('id', progress.id)
        .select('*')
        .single()

      if (error) throw error

      updatedProgress = data
    }

    return res.status(200).json({
      ok: true,
      mission: publicReadingMissionProgress(mission, updatedProgress),
    })
  } catch (error) {
    console.error('TRACK READING MISSION PROGRESS ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to track reading mission progress',
      error: error.message,
    })
  }
}

export async function claimReadingMissionReward(req, res) {
  try {
    const userId = getUserId(req)
    const missionId = String(req.params.missionId || '').trim()

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'User is required' })
    }

    const audience = await getReaderMissionAudience(userId, true)
    const mission = await getActiveReadingMission(missionId, audience, userId)

    if (!mission) {
      return res.status(404).json({ ok: false, message: 'Reading mission not found' })
    }

    if (mission.smart_auto) {
      await getOrCreateWallet(userId)
      const result = await runSmartAutoMissionAction({ userId, mission, action: 'claim' })
      if (!result.ok) return sendSmartAutoActionError(res, result, mission)
      const rewardCoins = Number(result.reward_coins || 0)
      return res.status(200).json({
        ok: true,
        wallet: publicWallet(result.wallet),
        mission: publicReadingMissionProgress(mission, result.progress),
        missions: await getReaderReadingMissions(userId),
        reward: { coins: rewardCoins, gems: rewardCoins },
        history_item: result.history_item ? publicHistoryItem(result.history_item) : null,
        message: 'Reading mission reward claimed',
      })
    }
    const progress = await getOrCreateReadingMissionProgress(userId, mission)
    const publicProgress = publicReadingMissionProgress(mission, progress)

    if (publicProgress.claimed) {
      return res.status(400).json({
        ok: false,
        message: 'Reading mission already claimed',
        mission: publicProgress,
      })
    }

    if (!publicProgress.completed) {
      return res.status(400).json({
        ok: false,
        message: 'Reading mission is not completed yet',
        mission: publicProgress,
      })
    }

    const rewardCoins = Number(mission.reward_coins || 0)
    const wallet = await getOrCreateWallet(userId)
    const now = new Date().toISOString()

    const { data: updatedWallet, error: walletError } = await supabase
      .from('user_wallets')
      .update({
        gem_balance: Number(wallet.gem_balance || 0) + rewardCoins,
        updated_at: now,
      })
      .eq('user_id', userId)
      .select('*')
      .single()

    if (walletError) throw walletError

    const { data: updatedProgress, error: progressError } = await supabase
      .from('reader_reading_mission_progress')
      .update({
        claimed_at: now,
        updated_at: now,
      })
      .eq('id', progress.id)
      .select('*')
      .single()

    if (progressError) throw progressError

    const { data: historyItem, error: historyError } = await supabase
      .from('reader_reward_history')
      .insert({
        user_id: userId,
        source_key: 'reading_mission',
        source_title: mission.title || 'Reading Mission',
        amount_gems: rewardCoins,
        amount_vouchers: 0,
        story_cards: 0,
        metadata: {
          mission_id: mission.id,
          story_link: mission.story_link,
          target_minutes: Number(mission.target_minutes || 0),
          active_seconds: publicProgress.active_seconds,
          coins: rewardCoins,
        },
      })
      .select('*')
      .single()

    if (historyError) throw historyError

    return res.status(200).json({
      ok: true,
      wallet: publicWallet(updatedWallet),
      mission: publicReadingMissionProgress(mission, updatedProgress),
      missions: await getReaderReadingMissions(userId),
      reward: {
        coins: rewardCoins,
        gems: rewardCoins,
      },
      history_item: historyItem ? publicHistoryItem(historyItem) : null,
      message: 'Reading mission reward claimed',
    })
  } catch (error) {
    console.error('CLAIM READING MISSION REWARD ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to claim reading mission reward',
      error: error.message,
    })
  }
}


const WEEKLY_SESSION_CACHE_MS = 60 * 1000
const WEEKLY_SESSION_CACHE_MAX = 1000
const weeklySessionCache = new Map()

function getWeeklySessionCache(userId, weekStart, episodeId) {
  const key = JSON.stringify([String(userId), weekStart, String(episodeId)])
  const cached = weeklySessionCache.get(key)
  if (!cached) return null
  if (cached.expiresAt <= Date.now()) {
    weeklySessionCache.delete(key)
    return null
  }
  return cached.value
}

function rememberWeeklySession(userId, weekStart, episodeId, value) {
  const userKey = String(userId)
  for (const [key, entry] of weeklySessionCache) {
    if (entry.userId === userKey && entry.weekStart === weekStart) {
      weeklySessionCache.delete(key)
    }
  }
  const key = JSON.stringify([userKey, weekStart, String(episodeId)])
  weeklySessionCache.set(key, {
    userId: userKey,
    weekStart,
    value,
    expiresAt: Date.now() + WEEKLY_SESSION_CACHE_MS,
  })
  while (weeklySessionCache.size > WEEKLY_SESSION_CACHE_MAX) {
    weeklySessionCache.delete(weeklySessionCache.keys().next().value)
  }
}

function getWeeklyReadingWeekStartKey(date = new Date()) {
  const dateKey = getPhnomPenhDateKey(date)
  const localDate = new Date(`${dateKey}T00:00:00.000Z`)
  const day = localDate.getUTCDay()
  const daysFromMonday = (day + 6) % 7

  return addDays(dateKey, -daysFromMonday)
}

async function trackWeeklyReadingSessionProgress({
  userId,
  storyId,
  episodeId,
  readingPercent,
}) {
  if (
    !userId ||
    !storyId ||
    !episodeId ||
    Number(readingPercent || 0) < 80
  ) {
    return null
  }

  const weekStart = getWeeklyReadingWeekStartKey()
  const cachedWeekly = getWeeklySessionCache(
    userId,
    weekStart,
    episodeId
  )

  if (cachedWeekly) return cachedWeekly

  const weeklyResult = await recordTaskWeeklySession({
    userId,
    storyId,
    episodeId,
    weekStart,
  })

  if (!weeklyResult) return null

  rememberWeeklySession(
    userId,
    weekStart,
    episodeId,
    weeklyResult
  )

  return weeklyResult
}


function buildMissionProgressRow({
  userId,
  storyId,
  mission,
  existing,
  secondsToAdd,
  now,
}) {
  const todayKey = getPhnomPenhDateKey()
  let base = existing || null

  if (base) {
    const updatedDate = base.updated_at
      ? new Date(base.updated_at)
      : null
    const progressDate =
      updatedDate &&
      !Number.isNaN(updatedDate.getTime())
        ? getPhnomPenhDateKey(updatedDate)
        : ''

    if (progressDate !== todayKey) {
      base = {
        ...base,
        story_id: storyId || null,
        active_seconds: 0,
        completed_at: null,
        claimed_at: null,
        updated_at: now,
      }
    }
  } else {
    base = {
      user_id: userId,
      mission_id: mission.id,
      story_id: storyId || null,
      active_seconds: 0,
      completed_at: null,
      claimed_at: null,
      created_at: now,
      updated_at: now,
    }
  }

  const targetSeconds =
    getMissionTargetSeconds(mission)
  const currentSeconds = Math.min(
    targetSeconds,
    Math.max(
      0,
      Number(base.active_seconds || 0)
    )
  )
  const nextSeconds = Math.min(
    targetSeconds,
    currentSeconds + secondsToAdd
  )
  const actualSecondsAdded = Math.max(
    0,
    nextSeconds - currentSeconds
  )
  const completedAt =
    base.completed_at ||
    (nextSeconds >= targetSeconds
      ? now
      : null)

  const shouldWrite =
    !existing ||
    (
      Boolean(existing) &&
      (
        String(base.updated_at || '') === now ||
        (
          actualSecondsAdded > 0 &&
          !base.claimed_at
        )
      ) &&
      (
        actualSecondsAdded > 0 ||
        String(base.updated_at || '') === now
      )
    )

  const row =
    actualSecondsAdded > 0 &&
    !base.claimed_at
      ? {
          ...base,
          story_id: storyId || null,
          active_seconds: nextSeconds,
          completed_at: completedAt,
          updated_at: now,
        }
      : base

  return {
    mission,
    row,
    shouldWrite,
  }
}

async function updateReadingMissionProgressBatch({
  userId,
  storyId,
  missions,
  progressRows,
  secondsToAdd,
  now,
}) {
  const progressByMissionId = new Map()

  for (const row of progressRows || []) {
    const key = String(row.mission_id)

    if (progressByMissionId.has(key)) {
      throw new Error(
        'Duplicate reading mission progress'
      )
    }

    progressByMissionId.set(key, row)
  }

  const prepared = (missions || []).map(
    (mission) =>
      buildMissionProgressRow({
        userId,
        storyId,
        mission,
        existing:
          progressByMissionId.get(
            String(mission.id)
          ) || null,
        secondsToAdd,
        now,
      })
  )

  const existingWrites = prepared
    .filter(
      (item) =>
        item.shouldWrite &&
        item.row?.id
    )
    .map((item) => item.row)

  const newWrites = prepared
    .filter(
      (item) =>
        item.shouldWrite &&
        !item.row?.id
    )
    .map((item) => item.row)

  const [
    existingResult,
    newResult,
  ] = await Promise.all([
    existingWrites.length
      ? supabase
          .from(
            'reader_reading_mission_progress'
          )
          .upsert(
            existingWrites,
            {
              onConflict: 'id',
            }
          )
          .select('*')
      : Promise.resolve({
          data: [],
          error: null,
        }),
    newWrites.length
      ? supabase
          .from(
            'reader_reading_mission_progress'
          )
          .insert(newWrites)
          .select('*')
      : Promise.resolve({
          data: [],
          error: null,
        }),
  ])

  if (existingResult.error) {
    throw existingResult.error
  }

  if (newResult.error) {
    throw newResult.error
  }

  const savedByMissionId = new Map(
    [
      ...(existingResult.data || []),
      ...(newResult.data || []),
    ].map((row) => [
      String(row.mission_id),
      row,
    ])
  )

  return prepared.map(
    ({ mission, row }) =>
      publicReadingMissionProgress(
        mission,
        savedByMissionId.get(
          String(mission.id)
        ) || row
      )
  )
}

export async function trackReadingSessionProgress(req, res) {
  const startedAt = Date.now()
  let sessionStage = 'start'
  const diagnostic = {
    lock_wait_ms: 0,
    daily_ms: 0,
    missions_ms: 0,
    weekly_ms: 0,
    matching_missions: 0,
    claimable_missions: 0,
    daily_seconds_added: 0,
    daily_reward_cache_hit: false,
    daily_done: false,
    missions_done: false,
    weekly_attempted: false,
    weekly_tracked: false,
  }

  try {
    const userId = getUserId(req)
    const storyId = cleanUuid(req.body?.story_id)
    const episodeId = cleanUuid(req.body?.episode_id)
    const rawReadingPercent = Number(
      req.body?.reading_percent || 0
    )
    const readingPercent =
      Number.isFinite(rawReadingPercent)
        ? Math.min(
            100,
            Math.max(0, rawReadingPercent)
          )
        : 0

    const requestedSeconds = Math.floor(
      Number(
        req.body?.seconds ||
        req.body?.seconds_added ||
        0
      )
    )
    const secondsToAdd = Number.isFinite(requestedSeconds)
      ? Math.min(MAX_MISSION_EVENT_SECONDS, Math.max(0, requestedSeconds))
      : 0

    markRequestDiagnostic({
      feature: 'reading_session_progress',
      session_stage: 'received',
      requested_seconds:
        Number.isFinite(requestedSeconds)
          ? requestedSeconds
          : 0,
      seconds_to_add: secondsToAdd,
      reading_percent: readingPercent,
      has_episode: Boolean(episodeId),
    })

    if (!userId) {
      markRequestDiagnostic({
        session_stage: 'rejected',
        session_result: 'missing_user',
      })

      return res.status(401).json({
        ok: false,
        message: 'User is required',
      })
    }

    if (!storyId) {
      markRequestDiagnostic({
        session_stage: 'rejected',
        session_result: 'invalid_story',
      })

      return res.status(400).json({
        ok: false,
        message: 'Valid story is required',
      })
    }

    if (secondsToAdd <= 0) {
      markRequestDiagnostic({
        session_stage: 'rejected',
        session_result: 'invalid_seconds',
      })

      return res.status(400).json({
        ok: false,
        message:
          'Reading seconds must be greater than zero',
      })
    }

    sessionStage = 'lock_wait'
    const lockStartedAt = Date.now()

    const result =
      await withReadingSessionLock(
        userId,
        async () => {
          diagnostic.lock_wait_ms =
            Date.now() - lockStartedAt

          sessionStage = 'daily_reward'
          const dailyStartedAt = Date.now()
          const now =
            new Date().toISOString()
          const dailyResult =
            await getReadingSessionDailyReward(
              userId,
              getPhnomPenhDateKey(),
              secondsToAdd
            )

          diagnostic.daily_reward_cache_hit = dailyResult.cacheHit

          const updatedDailyReward =
            dailyResult.reward
          const actualDailySeconds =
            dailyResult.secondsAdded

          diagnostic.daily_seconds_added =
            actualDailySeconds

          if (actualDailySeconds > 0) {
            queueReadingRewardEvent({
              user_id: userId,
              reward_date: updatedDailyReward.reward_date,
              story_id: storyId,
              episode_id: episodeId,
              seconds_added: actualDailySeconds,
              active_seconds_after: updatedDailyReward.active_seconds,
              event_type: 'heartbeat',
            })
          }

          diagnostic.daily_ms =
            Date.now() - dailyStartedAt

          sessionStage = 'missions'
          const missionsStartedAt =
            Date.now()

          const audience =
  await getReaderMissionAudience(userId)

const missionCatalog = await getReaderMissionCatalog(userId, { audience, cached: true })
          const missions = missionCatalog.missions
          const smartAuto = missionCatalog.mode === 'smart_auto'

          const matchingMissions =
            (missions || []).filter(
              (mission) =>
                missionMatchesStory(
                  mission,
                  storyId
                )
            )

          diagnostic.matching_missions =
            matchingMissions.length

          const {
            data: progressRows,
            error: progressRowsError,
          } =
            matchingMissions.length && !smartAuto
              ? await supabase
                  .from(
                    'reader_reading_mission_progress'
                  )
                  .select('*')
                  .eq(
                    'user_id',
                    userId
                  )
                  .in(
                    'mission_id',
                    matchingMissions.map(
                      (mission) =>
                        mission.id
                    )
                  )
              : {
                  data: [],
                  error: null,
                }

          if (progressRowsError) {
            throw progressRowsError
          }

          const updatedMissions = smartAuto
            ? (await Promise.all(matchingMissions.map(async mission => {
                const result = await runSmartAutoMissionAction({ userId, mission, storyId, action: 'track', seconds: secondsToAdd })
                if (!result.ok) return null
                return publicReadingMissionProgress(mission, result.progress)
              }))).filter(Boolean)
            : await updateReadingMissionProgressBatch({
              userId,
              storyId,
              missions:
                matchingMissions,
              progressRows:
                progressRows || [],
              secondsToAdd,
              now,
            })

          diagnostic.missions_ms =
            Date.now() - missionsStartedAt

          const readingReward =
            publicReadingReward(
              updatedDailyReward
            )
          const claimableMissions =
            updatedMissions.filter(
              (mission) =>
                mission.claimable &&
                !mission.claimed
            )

          diagnostic.claimable_missions =
            claimableMissions.length
          diagnostic.daily_done =
            Boolean(readingReward.done_today)
          diagnostic.missions_done =
            updatedMissions.length === 0 ||
            updatedMissions.every(
              (mission) =>
                mission.completed ||
                mission.claimed
            )

          const missionCoins =
            claimableMissions.reduce(
              (total, mission) =>
                total +
                Number(
                  mission.reward_coins ||
                  0
                ),
              0
            )
          const dailyCoins = Number(
            readingReward
              .claimable_coins || 0
          )

          let weeklyReading = null

          if (
            episodeId &&
            readingPercent >= 80
          ) {
            sessionStage = 'weekly'
            diagnostic.weekly_attempted = true
            const weeklyStartedAt =
              Date.now()

            try {
              weeklyReading =
                await trackWeeklyReadingSessionProgress({
                  userId,
                  storyId,
                  episodeId,
                  readingPercent,
                })

              diagnostic.weekly_tracked =
                Boolean(
                  weeklyReading?.tracked
                )

              const eventWindow = getShadowReadEventReadingWindow()
              if (weeklyReading && eventWindow) {
                const cacheKey = [
                  userId,
                  eventWindow.startsOn,
                  eventWindow.dayNumber,
                  episodeId,
                ].join(':')
                const checkedAt = Date.now()
                if ((shadowReadEventScoreCache.get(cacheKey) || 0) <= checkedAt) {
                  shadowReadEventScoreCache.set(cacheKey, checkedAt + 120000)
                  if (shadowReadEventScoreCache.size > 3000) {
                    shadowReadEventScoreCache.delete(
                      shadowReadEventScoreCache.keys().next().value
                    )
                  }
                  try {
                    const score = await recordShadowReadEventReadingScore({
                      userId,
                      storyId,
                      episodeId,
                    })
                    const resolved = score?.awarded === true ||
                      score?.reason === 'no_matching_mission' ||
                      (Array.isArray(score?.missions) && score.missions.length > 0 &&
                        score.missions.every((mission) =>
                          mission.awarded === true ||
                          ['duplicate_evidence', 'mission_points_complete'].includes(mission.reason)
                        ))
                    if (resolved) {
                      shadowReadEventScoreCache.set(cacheKey, Date.now() + 86400000)
                    }
                  } catch (scoreError) {
                    shadowReadEventScoreCache.delete(cacheKey)
                    console.error('SHADOW_READ_EVENT_SCORE_ERROR', {
                      code: scoreError?.code || scoreError?.name || 'unknown',
                    })
                  }
                }
              }

            } catch (error) {
              diagnostic.weekly_error =
                error?.code ||
                error?.name ||
                'unknown'

              console.error(
                'WEEKLY_READING_SESSION_ERROR',
                error
              )
            } finally {
              diagnostic.weekly_ms =
                Date.now() - weeklyStartedAt
            }
          }

          return {
            reading_reward:
              readingReward,
            missions:
              updatedMissions,
            weekly_reading:
              weeklyReading,
            claimable: {
              daily_coins:
                dailyCoins,
              mission_ids:
                claimableMissions.map(
                  (mission) =>
                    mission.id
                ),
              mission_coins:
                missionCoins,
              total_coins:
                dailyCoins +
                missionCoins,
            },
          }
        }
      )

    markRequestDiagnostic({
      feature: 'reading_session_progress',
      session_stage: 'success',
      session_result: 'success',
      ...diagnostic,
      total_ms:
        Date.now() - startedAt,
    })

    return res.status(200).json({
      ok: true,
      ...result,
    })
  } catch (error) {
    markRequestDiagnostic({
      feature: 'reading_session_progress',
      session_stage: sessionStage,
      session_result: 'error',
      error_code:
        error?.code ||
        error?.name ||
        'unknown',
      ...diagnostic,
      total_ms:
        Date.now() - startedAt,
    })

    console.error(
      'TRACK READING SESSION ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      message:
        'Failed to track reading session',
      error: error.message,
    })
  }
}

export async function getDailyVoteReward(req, res) {
  try {
    const userId = getUserId(req)

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'User is required',
      })
    }

    const dailyVoteReward = await getDailyVoteRewardState(userId)

    return res.status(200).json({
      ok: true,
      daily_vote_reward: dailyVoteReward,
    })
  } catch (error) {
    console.error('GET DAILY VOTE REWARD ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to load daily vote reward',
      error: error.message,
    })
  }
}

export async function claimDailyVoteReward(req, res) {
  try {
    const userId = getUserId(req)

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'User is required',
      })
    }

    const currentState = await getDailyVoteRewardState(userId)

    if (currentState.claimed) {
      return res.status(200).json({
        ok: true,
        already_claimed: true,
        daily_vote_reward: currentState,
        message: 'Daily Vote reward already claimed',
      })
    }

    if (!currentState.completed) {
      return res.status(400).json({
        ok: false,
        message: 'Complete all daily missions first',
        daily_vote_reward: currentState,
      })
    }

    const { error: claimError } = await supabase.rpc(
      'claim_reader_daily_vote_reward',
      {
        p_user_id: userId,
        p_reward_date: currentState.reward_date,
        p_reward_votes: currentState.reward_votes,
        p_is_premium: currentState.is_premium,
      }
    )

    if (claimError) {
      if (
        String(claimError.message || '').includes(
          'DAILY_VOTE_ALREADY_CLAIMED'
        )
      ) {
        const alreadyClaimedState = await getDailyVoteRewardState(userId)

        return res.status(200).json({
          ok: true,
          already_claimed: true,
          daily_vote_reward: alreadyClaimedState,
          message: 'Daily Vote reward already claimed',
        })
      }

      throw claimError
    }

    const [wallet, dailyVoteReward] = await Promise.all([
      getOrCreateWallet(userId),
      getDailyVoteRewardState(userId),
    ])

    return res.status(200).json({
      ok: true,
      wallet: publicWallet(wallet),
      reward: {
        votes: currentState.reward_votes,
      },
      daily_vote_reward: dailyVoteReward,
      message: `+${currentState.reward_votes} Vote${
        currentState.reward_votes > 1 ? 's' : ''
      } added`,
    })
  } catch (error) {
    console.error('CLAIM DAILY VOTE REWARD ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to claim daily Vote reward',
      error: error.message,
    })
  }
}

export async function getTaskHistory(req, res) {
  try {
    const userId = getUserId(req)

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'User is required' })
    }

    const { data, error } = await supabase
      .from('reader_reward_history')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(200)

    if (error) throw error

    const todayKey = getPhnomPenhDateKey()
    const weekStartDate = new Date(`${todayKey}T00:00:00.000Z`)
    weekStartDate.setUTCDate(weekStartDate.getUTCDate() - 6)
    const weekStartKey = weekStartDate.toISOString().slice(0, 10)
    const monthKey = todayKey.slice(0, 7)
    const yearKey = todayKey.slice(0, 4)

    const items = data || []

    function sumBy(filter) {
      return items
        .filter(filter)
        .reduce((total, item) => total + Number(item.amount_gems || 0), 0)
    }

    const summary = {
      today: sumBy((item) => getPhnomPenhDateKey(new Date(item.created_at)) === todayKey),
      this_week: sumBy((item) => {
        const key = getPhnomPenhDateKey(new Date(item.created_at))
        return key >= weekStartKey && key <= todayKey
      }),
      this_month: sumBy((item) => getPhnomPenhDateKey(new Date(item.created_at)).startsWith(monthKey)),
      this_year: sumBy((item) => getPhnomPenhDateKey(new Date(item.created_at)).startsWith(yearKey)),
      total: sumBy(() => true),
    }

    return res.status(200).json({
      ok: true,
      summary,
      history: items.map(publicHistoryItem),
    })
  } catch (error) {
    console.error('GET TASK HISTORY ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to load reward history',
      error: error.message,
    })
  }
}
