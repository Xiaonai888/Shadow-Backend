import { supabase } from '../config/supabase.js'

const READING_EVENT_FLUSH_MS = 5 * 1000
const READING_EVENT_RETRY_MS = 5 * 1000
const READING_EVENT_BATCH_SIZE = 200
const READING_EVENT_QUEUE_LIMIT = 10000

let readingEventQueue = []
let readingEventTimer = null
let readingEventFlushPromise = null
let retryNotBefore = 0

function scheduleReadingEventFlush(delay = READING_EVENT_FLUSH_MS) {
  if (readingEventTimer || readingEventFlushPromise || !readingEventQueue.length) return
  const wait = Math.max(0, delay, retryNotBefore - Date.now())
  readingEventTimer = setTimeout(() => {
    readingEventTimer = null
    void flushReadingRewardEvents()
  }, wait)
  readingEventTimer.unref?.()
}

function finiteNonnegativeInteger(value) {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : null
}

function normalizeReadingEvent(event) {
  const secondsAdded = finiteNonnegativeInteger(event?.seconds_added)
  const activeSeconds = finiteNonnegativeInteger(event?.active_seconds_after)
  if (!event?.user_id || !event?.reward_date ||
      secondsAdded === null || secondsAdded <= 0 || activeSeconds === null) return null

  return {
    user_id: event.user_id,
    reward_date: event.reward_date,
    story_id: event.story_id || null,
    episode_id: event.episode_id || null,
    seconds_added: secondsAdded,
    active_seconds_after: activeSeconds,
    event_type: event.event_type || 'heartbeat',
  }
}

export function queueReadingRewardEvent(event) {
  const normalized = normalizeReadingEvent(event)
  if (!normalized) return false
  if (readingEventQueue.length >= READING_EVENT_QUEUE_LIMIT) {
    console.error('READING_REWARD_EVENT_QUEUE_FULL', readingEventQueue.length)
    return false
  }

  readingEventQueue.push(normalized)
  if (readingEventQueue.length >= READING_EVENT_BATCH_SIZE &&
      !readingEventFlushPromise && Date.now() >= retryNotBefore) {
    if (readingEventTimer) {
      clearTimeout(readingEventTimer)
      readingEventTimer = null
    }
    void flushReadingRewardEvents()
  } else {
    scheduleReadingEventFlush()
  }
  return true
}

export async function flushReadingRewardEvents() {
  if (readingEventFlushPromise) return readingEventFlushPromise
  if (!readingEventQueue.length) return true
  if (readingEventTimer) {
    clearTimeout(readingEventTimer)
    readingEventTimer = null
  }

  const batch = readingEventQueue.splice(0, READING_EVENT_BATCH_SIZE)
  // Register the promise before awaiting, so incoming events cannot start
  // a second concurrent insert for this same batch.
  const request = (async () => {
    try {
      const { error } = await supabase.from('reader_reading_reward_events').insert(batch)
      if (error) throw error
      retryNotBefore = 0
      return true
    } catch (error) {
      // Preserve the oldest records. In an overfull queue, newer queued
      // telemetry is discarded rather than silently dropping the failed batch.
      readingEventQueue = [...batch, ...readingEventQueue]
        .slice(0, READING_EVENT_QUEUE_LIMIT)
      retryNotBefore = Date.now() + READING_EVENT_RETRY_MS
      console.error('READING_REWARD_EVENT_BATCH_ERROR:', error)
      return false
    }
  })()
  readingEventFlushPromise = request
  try {
    return await request
  } finally {
    if (readingEventFlushPromise === request) readingEventFlushPromise = null
    if (readingEventQueue.length) {
      scheduleReadingEventFlush(
        retryNotBefore > Date.now() ? READING_EVENT_RETRY_MS : READING_EVENT_FLUSH_MS
      )
    }
  }
}
