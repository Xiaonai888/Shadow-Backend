import { supabase } from '../config/supabase.js'
import { createChatAutoDeleteIdlePolicy } from './chatAutoDeleteIdlePolicy.service.js'

const CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000
const CLEANUP_START_DELAY_MS = 2 * 60 * 1000
const AUTO_DELETE_INTERVAL_MS = 2 * 60 * 1000
const AUTO_DELETE_START_DELAY_MS = 10 * 1000

let cleanupStarted = false
let cleanupRunning = false
let autoDeleteRunning = false

async function writeSystemLog(result) {
  try {
    const { error } = await supabase.from('chat_admin_access_logs').insert({
      admin_id: 'system:retention-cleanup',
      admin_role: 'system',
      conversation_id: null,
      message_id: null,
      action: 'scheduled_retention_purge',
      reason: 'Automatic 90-day chat evidence cleanup',
      ip_address: null,
      user_agent: null,
      metadata: { result },
    })
    if (error) throw error
  } catch (error) {
    console.warn('CHAT RETENTION CLEANUP LOG WARNING:', error?.message || error)
  }
}

async function writeAutoDeleteLog(result) {
  if (Number(result?.expired_messages || 0) <= 0) return
  try {
    const { error } = await supabase.from('chat_admin_access_logs').insert({
      admin_id: 'system:auto-delete',
      admin_role: 'system',
      conversation_id: null,
      message_id: null,
      action: 'scheduled_chat_auto_delete',
      reason: 'Automatic chat message expiration',
      ip_address: null,
      user_agent: null,
      metadata: { result },
    })
  } catch (error) {
    console.warn('CHAT AUTO DELETE LOG WARNING:', error?.message || error)
  }
}

export async function runChatRetentionCleanup() {
  if (cleanupRunning) return { ok: true, skipped: true }
  cleanupRunning = true
  try {
    const { data, error } = await supabase.rpc('purge_expired_chat_data')
    if (error) throw error
    const result = { ok: true, ...(data || {}) }
    await writeSystemLog(result)
    return result
  } catch (error) {
    console.error('CHAT RETENTION CLEANUP ERROR:', error)
    return {
      ok: false,
      error: String(error?.message || error || 'Cleanup failed').slice(0, 500),
    }
  } finally {
    cleanupRunning = false
  }
}

export async function runChatAutoDeleteCleanup() {
  if (autoDeleteRunning) return { ok: true, skipped: true }
  autoDeleteRunning = true
  try {
    const { data, error } = await supabase.rpc('expire_due_chat_messages')
    if (error) throw error
    const result = { ok: true, ...(data || {}) }
    await writeAutoDeleteLog(result)
    return result
  } catch (error) {
    console.error('CHAT AUTO DELETE CLEANUP ERROR:', error)
    return {
      ok: false,
      error: String(error?.message || error || 'Auto-delete cleanup failed').slice(0, 500),
    }
  } finally {
    autoDeleteRunning = false
  }
}

export function startChatRetentionCleanup() {
  if (cleanupStarted) return
  cleanupStarted = true

  const retentionEnabled = process.env.ENABLE_CHAT_RETENTION_CLEANUP !== 'false'
  const autoDeleteEnabled = process.env.ENABLE_CHAT_AUTO_DELETE_CLEANUP !== 'false'

  if (retentionEnabled) {
    const startTimer = setTimeout(() => { void runChatRetentionCleanup() }, CLEANUP_START_DELAY_MS)
    const interval = setInterval(() => { void runChatRetentionCleanup() }, CLEANUP_INTERVAL_MS)
    startTimer.unref?.()
    interval.unref?.()
  }

  if (autoDeleteEnabled) {
    // One existing timeout chain only; policy is synchronous and cannot make SQL calls.
    // Disabled by default to preserve the original 2-minute expiration check.
    const idlePolicy = createChatAutoDeleteIdlePolicy({
      enabled: () => process.env.CHAT_AUTO_DELETE_IDLE_BACKOFF_ENABLED === 'true',
      baseMs: AUTO_DELETE_INTERVAL_MS,
    })
    const scheduleAutoDelete = (delay) => {
      const timer = setTimeout(async () => {
        let result
        try {
          result = await runChatAutoDeleteCleanup()
        } catch (error) {
          // Unexpected errors also retain the original bounded failure retry.
          console.error('CHAT AUTO DELETE SCHEDULER ERROR:', error)
          result = { ok: false }
        }
        scheduleAutoDelete(idlePolicy.next(result))
      }, delay)
      timer.unref?.()
    }
    scheduleAutoDelete(AUTO_DELETE_START_DELAY_MS)
  }
}
