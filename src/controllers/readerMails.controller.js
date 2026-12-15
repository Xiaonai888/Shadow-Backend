import { supabase } from '../config/supabase.js'
import { createReferralWelcomeGiftService } from '../services/referralWelcomeGift.service.js'
import { isReferralWelcomeGiftMail } from '../services/referralWelcomeGiftPolicy.service.js'
import { applyReferralWelcomeGiftRetention } from '../services/referralWelcomeGiftRetention.service.js'

const MAIL_RETENTION_DAYS = 365
const REMINDER_MAIL_RETENTION_DAYS = 7
const DAILY_CHECKIN_REMINDER_PREFIX = 'daily_checkin_reminder_'
const DEFAULT_MAIL_LIMIT = 30
const MAX_MAIL_LIMIT = 100
const MAIL_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000
const MAIL_SELECT =
  'id, user_id, sender_type, mail_type, title, message, detail, action_type, reward_type, reward_amount, link, image_url, reference_id, is_read, read_at, claimed_at, created_at'
const WALLET_SELECT = 'user_id, diamond_balance, gem_balance, updated_at'

const mailCleanupAtByUser = new Map()

function getUserId(req) {
  return req.user?.user_id || req.user?.id || null
}

function normalizeMailType(value) {
  const type = String(value || '').trim().toLowerCase()
  return ['admin', 'reward', 'system', 'coupon', 'event', 'payment'].includes(type)
    ? type
    : 'admin'
}

function getPage(value) {
  const page = Number.parseInt(String(value || ''), 10)
  return Number.isFinite(page) && page > 0 ? page : 1
}

function getLimit(value) {
  const limit = Number.parseInt(String(value || ''), 10)
  if (!Number.isFinite(limit) || limit <= 0) return DEFAULT_MAIL_LIMIT
  return Math.min(limit, MAX_MAIL_LIMIT)
}

function shouldIncludeCounts(value) {
  return String(value ?? 'true').trim().toLowerCase() !== 'false'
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

function getPhnomPenhTimeParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Phnom_Penh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date)

  return {
    hour: Number(parts.find((part) => part.type === 'hour')?.value || 0),
    minute: Number(parts.find((part) => part.type === 'minute')?.value || 0),
  }
}

function publicMail(item) {
  return {
    id: item.id,
    user_id: item.user_id,
    sender_type: item.sender_type || 'system',
    mail_type: item.mail_type || 'admin',
    title: item.title || '',
    message: item.message || '',
    detail: item.detail || '',
    action_type: item.action_type || '',
    reward_type: item.reward_type || '',
    reward_amount: Number(item.reward_amount || 0),
    link: item.link || '',
    image_url: item.image_url || '',
    reference_id: item.reference_id || '',
    is_read: Boolean(item.is_read),
    read_at: item.read_at || null,
    claimed_at: item.claimed_at || null,
    created_at: item.created_at,
  }
}

async function cleanupOldMails(userId) {
  if (!userId) return

  const now = new Date().toISOString()
  const cutoffDate = new Date()
  cutoffDate.setDate(cutoffDate.getDate() - MAIL_RETENTION_DAYS)

  const { error } = await supabase
    .from('reader_mails')
    .update({ deleted_at: now })
    .eq('user_id', userId)
    .is('deleted_at', null)
    .or('reference_id.is.null,reference_id.neq.referral_welcome_gift_v1,claimed_at.not.is.null')
    .lt('created_at', cutoffDate.toISOString())

  if (error) {
    console.error('CLEANUP OLD READER MAILS ERROR:', error)
  }

  const reminderCutoffDate = new Date()
  reminderCutoffDate.setDate(
    reminderCutoffDate.getDate() - REMINDER_MAIL_RETENTION_DAYS
  )

  const { error: reminderCleanupError } = await supabase
    .from('reader_mails')
    .update({ deleted_at: now })
    .eq('user_id', userId)
    .is('deleted_at', null)
    .ilike('reference_id', `${DAILY_CHECKIN_REMINDER_PREFIX}%`)
    .lt('created_at', reminderCutoffDate.toISOString())

  if (reminderCleanupError) {
    console.error(
      'CLEANUP DAILY CHECKIN REMINDER MAILS ERROR:',
      reminderCleanupError
    )
  }
}

function scheduleMailCleanup(userId) {
  if (!userId) return

  const key = String(userId)
  const now = Date.now()
  const lastCleanupAt = Number(mailCleanupAtByUser.get(key) || 0)

  if (now - lastCleanupAt < MAIL_CLEANUP_INTERVAL_MS) return

  mailCleanupAtByUser.set(key, now)

  cleanupOldMails(userId).catch((error) => {
    mailCleanupAtByUser.delete(key)
    console.error('READER MAIL WRITE CLEANUP ERROR:', error)
  })
}


function getMailRetentionCutoffs() {
  const now = new Date()
  const generalCutoff = new Date(now)
  generalCutoff.setDate(generalCutoff.getDate() - MAIL_RETENTION_DAYS)

  const reminderCutoff = new Date(now)
  reminderCutoff.setDate(
    reminderCutoff.getDate() - REMINDER_MAIL_RETENTION_DAYS
  )

  return {
    generalCutoff: generalCutoff.toISOString(),
    reminderCutoff: reminderCutoff.toISOString(),
  }
}

function applyRetentionFilter(query) {
  const { generalCutoff, reminderCutoff } = getMailRetentionCutoffs()

  return applyReferralWelcomeGiftRetention(query, {
    generalCutoff,
    reminderCutoff,
  })
}

function applyMailTypeFilter(query, type) {
  if (type === 'unread') return query.eq('is_read', false)
  if (type === 'rewards') return query.eq('mail_type', 'reward')
  if (type === 'admin') return query.eq('mail_type', 'admin')
  if (type === 'system') return query.eq('sender_type', 'system')
  if (type !== 'all') return query.eq('mail_type', normalizeMailType(type))
  return query
}

async function countReaderMails(userId, type = 'all', systemCount = false) {
  let query = supabase
    .from('reader_mails')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .is('deleted_at', null)

  query = applyRetentionFilter(query)

  if (systemCount) {
    query = query.or('mail_type.eq.system,sender_type.eq.system')
  } else {
    query = applyMailTypeFilter(query, type)
  }

  const { count, error } = await query

  if (error) throw error
  return Number(count || 0)
}

async function getReaderMailCounts(userId) {
  const { generalCutoff, reminderCutoff } = getMailRetentionCutoffs()

  const { data, error } = await supabase.rpc(
    'shadow_reader_mail_counts_v2',
    {
      p_user_id: userId,
      p_general_cutoff: generalCutoff,
      p_reminder_cutoff: reminderCutoff,
    }
  )

  if (error) throw error

  const keys = ['all', 'unread', 'rewards', 'admin', 'system']

  if (keys.some(key => !Number.isSafeInteger(data?.[key]) || data[key] < 0)) {
    throw new Error('Invalid mail counts')
  }

  return data
}

async function getOrCreateWallet(userId) {
  const { data: existingWallet, error: existingError } = await supabase
    .from('user_wallets')
    .select(WALLET_SELECT)
    .eq('user_id', userId)
    .maybeSingle()

  if (existingError) throw existingError
  if (existingWallet) return existingWallet

  const { data, error } = await supabase
    .from('user_wallets')
    .insert({ user_id: userId, diamond_balance: 0, gem_balance: 0 })
    .select(WALLET_SELECT)
    .single()

  if (error) throw error
  return data
}

async function applyReward(userId, mail) {
  const rewardType = String(mail.reward_type || '').trim().toLowerCase()
  const rewardAmount = Number(mail.reward_amount || 0)

  if (!rewardType || rewardAmount <= 0) return null

  const now = new Date().toISOString()
  const wallet = await getOrCreateWallet(userId)

  if (rewardType === 'diamonds') {
    const { data, error } = await supabase
      .from('user_wallets')
      .update({
        diamond_balance: Number(wallet.diamond_balance || 0) + rewardAmount,
        updated_at: now,
      })
      .eq('user_id', userId)
      .select(WALLET_SELECT)
      .single()

    if (error) throw error
    return data
  }

  if (rewardType === 'gems' || rewardType === 'coins') {
    const { data, error } = await supabase
      .from('user_wallets')
      .update({
        gem_balance: Number(wallet.gem_balance || 0) + rewardAmount,
        updated_at: now,
      })
      .eq('user_id', userId)
      .select(WALLET_SELECT)
      .single()

    if (error) throw error
    return data
  }

  return wallet
}

export async function getDailyCheckInReminder(req, res) {
  try {
    const userId = getUserId(req)

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    const { data, error } = await supabase
      .from('reader_daily_checkin_reminders')
      .select('enabled')
      .eq('user_id', userId)
      .maybeSingle()

    if (error) throw error

    return res.status(200).json({
      ok: true,
      enabled: Boolean(data?.enabled),
    })
  } catch (error) {
    console.error('GET DAILY CHECKIN REMINDER ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to load reminder setting',
      error: error.message,
    })
  }
}

export async function updateDailyCheckInReminder(req, res) {
  try {
    const userId = getUserId(req)
    const enabled = Boolean(req.body?.enabled)

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    const { data, error } = await supabase.rpc(
      'set_daily_checkin_reminder_with_limit',
      {
        p_user_id: userId,
        p_enabled: enabled,
        p_limit: 10000,
      }
    )

    if (error) throw error

    const result = Array.isArray(data) ? data[0] : data

    if (!result) {
      throw new Error('Reminder limit check returned no result')
    }

    if (enabled && Boolean(result.just_reached_limit)) {
      try {
        const { sendTelegramMessage } = await import('../services/telegram.service.js')
        await sendTelegramMessage(
          `<b>⚠️ Daily Check-in Reminder Limit Reached</b>\n\nActive reminder subscribers: <b>${Number(result.enabled_count || 0).toLocaleString()}</b>\nNew reminder sign-ups are now blocked until a slot becomes available.`
        )
      } catch (notifyError) {
        console.error('REMINDER LIMIT ADMIN ALERT ERROR:', notifyError)
      }
    }

    if (enabled && !Boolean(result.enabled) && Boolean(result.limit_reached)) {
      return res.status(409).json({
        ok: false,
        code: 'REMINDER_LIMIT_REACHED',
        enabled: false,
        message: 'Reminder capacity is currently full. Please try again later.',
      })
    }

    scheduleMailCleanup(userId)

    return res.status(200).json({
      ok: true,
      enabled: Boolean(result.enabled),
      limit_reached: Boolean(result.limit_reached),
    })
  } catch (error) {
    console.error('UPDATE DAILY CHECKIN REMINDER ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to update reminder setting',
      error: error.message,
    })
  }
}


export async function sendDailyCheckInReminderMails() {
  const now = new Date()
  const time = getPhnomPenhTimeParts(now)

  if (time.hour !== 7) {
    return { ok: true, skipped: true, reason: 'Not 7 AM Cambodia time' }
  }

  const appId = String(process.env.ONESIGNAL_APP_ID || '').trim()
  const apiKey = String(process.env.ONESIGNAL_REST_API_KEY || '').trim()

  if (!appId || !apiKey) {
    throw new Error('Missing OneSignal backend configuration')
  }

  const todayKey = getPhnomPenhDateKey(now)

  const response = await fetch('https://api.onesignal.com/notifications', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      Authorization: `Key ${apiKey}`,
    },
    body: JSON.stringify({
      app_id: appId,
      target_channel: 'push',
      name: `Daily Check-in Reminder ${todayKey}`,
      included_segments: ['Daily Check-in Reminder'],
      headings: {
        en: "Don't forget today's check-in 🎁",
      },
      contents: {
        en: 'Your daily reward is ready! Open Task Center to claim your Coins and keep your streak going.',
      },
      url: 'https://www.shadowerabook.site/tasks',
    }),
  })

  const data = await response.json().catch(() => ({}))

  if (!response.ok || data.errors) {
    const detail = Array.isArray(data.errors)
      ? data.errors.join(', ')
      : String(data.errors || data.message || `HTTP ${response.status}`)

    throw new Error(`OneSignal push failed: ${detail}`)
  }

  return {
    ok: true,
    date: todayKey,
    provider: 'onesignal',
    notification_id: data.id || null,
    recipients: Number(data.recipients || 0),
  }
}


export async function runDailyCheckInReminderMails(req, res) {
  try {
    const secret = String(req.headers['x-cron-secret'] || '')
const expectedSecret = String(process.env.CRON_SECRET || '')

if (!expectedSecret || !secret || secret !== expectedSecret) {
      return res.status(403).json({ ok: false, message: 'Forbidden' })
    }

    const result = await sendDailyCheckInReminderMails()
    return res.status(200).json(result)
  } catch (error) {
    console.error('RUN DAILY CHECKIN REMINDER MAILS ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to send daily check-in reminder mails',
      error: error.message,
    })
  }
}

export async function getMyMails(req, res) {
  try {
    const userId = getUserId(req)
    const type = String(req.query.type || 'all').trim().toLowerCase()
    const page = getPage(req.query.page)
    const limit = getLimit(req.query.limit)
    const includeCounts = shouldIncludeCounts(req.query.include_counts)
    const from = (page - 1) * limit
    const to = from + limit - 1

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    let query = supabase
      .from('reader_mails')
      .select(MAIL_SELECT, { count: 'exact' })
      .eq('user_id', userId)
      .is('deleted_at', null)

    query = applyRetentionFilter(query)
    query = applyMailTypeFilter(query, type)
    query = query
      .order('created_at', { ascending: false })
      .range(from, to)

    const [{ data, error, count }, counts] = await Promise.all([
      query,
      includeCounts ? getReaderMailCounts(userId) : Promise.resolve(null),
    ])

    if (error) throw error

    const total = Number(count || 0)
    const hasMore = to + 1 < total

    res.set('Cache-Control', 'private, no-store')

    return res.status(200).json({
      ok: true,
      mails: (data || []).map(publicMail),
      ...(counts ? { counts } : {}),
      page,
      limit,
      total,
      has_more: hasMore,
      next_page: hasMore ? page + 1 : null,
    })
  } catch (error) {
    console.error('GET MY MAILS ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to load mails',
      error: error.message,
    })
  }
}

export async function getMyMailUnreadCount(req, res) {
  try {
    const userId = getUserId(req)

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    const unreadCount = await countReaderMails(userId, 'unread')

    res.set('Cache-Control', 'private, no-store')

    return res.status(200).json({
      ok: true,
      unread_count: unreadCount,
    })
  } catch (error) {
    console.error('GET MAIL UNREAD COUNT ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to load mail count',
      error: error.message,
    })
  }
}

export async function markMailAsRead(req, res) {
  try {
    const userId = getUserId(req)
    const mailId = String(req.params.mailId || '').trim()

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    if (!mailId) {
      return res.status(400).json({ ok: false, message: 'Mail ID is required' })
    }

    const { data, error } = await supabase
      .from('reader_mails')
      .update({
        is_read: true,
        read_at: new Date().toISOString(),
      })
      .eq('id', mailId)
      .eq('user_id', userId)
      .is('deleted_at', null)
      .select(MAIL_SELECT)
      .maybeSingle()

    if (error) throw error

    if (!data) {
      return res.status(404).json({ ok: false, message: 'Mail not found' })
    }

    scheduleMailCleanup(userId)

    return res.status(200).json({
      ok: true,
      mail: publicMail(data),
    })
  } catch (error) {
    console.error('MARK MAIL READ ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to mark mail as read',
      error: error.message,
    })
  }
}

export async function claimMailReward(req, res) {
  try {
    const userId = getUserId(req)
    const mailId = String(req.params.mailId || '').trim()

    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    if (!mailId) {
      return res.status(400).json({ ok: false, message: 'Mail ID is required' })
    }

    const { data: mail, error: mailError } = await supabase
      .from('reader_mails')
      .select(MAIL_SELECT)
      .eq('id', mailId)
      .eq('user_id', userId)
      .is('deleted_at', null)
      .maybeSingle()

    if (mailError) throw mailError

    if (!mail) {
      return res.status(404).json({ ok: false, message: 'Mail not found' })
    }

    if (mail.action_type !== 'claim') {
      return res.status(400).json({
        ok: false,
        message: 'This mail has no claim action',
      })
    }

    if (isReferralWelcomeGiftMail(mail)) {
  try {
    const result = await createReferralWelcomeGiftService(supabase).claim({
      userId,
      mailId,
    })

    return res.status(200).json({
      ...result,
      mail: publicMail(result.mail),
    })
  } catch (error) {
    return res.status(error.status || 503).json({
      ok: false,
      code: error.code || 'REFERRAL_WELCOME_GIFT_CLAIM_FAILED',
      message: 'Failed to claim referral welcome gift',
    })
  }
}

if (mail.claimed_at) {
  return res.status(200).json({
        ok: true,
        already_claimed: true,
        mail: publicMail(mail),
      })
    }

    const wallet = await applyReward(userId, mail)
    const now = new Date().toISOString()

    const { data: updatedMail, error: updateError } = await supabase
      .from('reader_mails')
      .update({
        is_read: true,
        read_at: mail.read_at || now,
        claimed_at: now,
      })
      .eq('id', mailId)
      .eq('user_id', userId)
      .is('deleted_at', null)
      .select(MAIL_SELECT)
      .single()

    if (updateError) throw updateError

    scheduleMailCleanup(userId)

    return res.status(200).json({
      ok: true,
      already_claimed: false,
      mail: publicMail(updatedMail),
      wallet,
    })
  } catch (error) {
    console.error('CLAIM MAIL REWARD ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to claim mail reward',
      error: error.message,
    })
  }
}

export async function createReaderMail({
  userId,
  senderType = 'system',
  mailType = 'admin',
  title,
  message,
  detail = '',
  actionType = '',
  rewardType = '',
  rewardAmount = 0,
  link = '',
  imageUrl = '',
  referenceId = '',
}) {
  if (!userId || !title || !message) return null

  const { data, error } = await supabase
    .from('reader_mails')
    .insert({
      user_id: userId,
      sender_type:
        String(senderType || 'system').trim().toLowerCase() === 'admin'
          ? 'admin'
          : 'system',
      mail_type: normalizeMailType(mailType),
      title: String(title || '').trim(),
      message: String(message || '').trim(),
      detail: String(detail || '').trim(),
      action_type: String(actionType || '').trim().toLowerCase(),
      reward_type: String(rewardType || '').trim().toLowerCase(),
      reward_amount: Number(rewardAmount || 0),
      link: String(link || '').trim(),
      image_url: String(imageUrl || '').trim(),
      reference_id: String(referenceId || '').trim(),
      is_read: false,
    })
    .select(MAIL_SELECT)
    .single()

  if (error) {
    console.error('CREATE READER MAIL ERROR:', error)
    return null
  }

  scheduleMailCleanup(userId)
  return publicMail(data)
}
