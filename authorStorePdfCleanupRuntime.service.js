import { supabase } from '../config/supabase.js'
import { createPdfCleanupStorage } from './authorStorePdfCleanupR2.service.js'
import { runExpiredPdfCleanup } from './authorStorePdfCleanupWorker.service.js'

let started = false
const DAY_MS = 86400000
const KH_OFFSET_MS = 7 * 3600000
const RUN_HOUR = 4

function delayToNextRun(now = Date.now()) {
  const local = now + KH_OFFSET_MS
  const day = Math.floor(local / DAY_MS) * DAY_MS
  let next = day + RUN_HOUR * 3600000 - KH_OFFSET_MS
  if (next <= now) next += DAY_MS
  return next - now
}

export function startAuthorStorePdfCleanup({ env = process.env, logger = console } = {}) {
  if (started || env.SHADOW_PDF_PROTECTION_CLEANUP_ENABLED !== 'true') return false
  let storage
  try { storage = createPdfCleanupStorage(env) }
  catch { logger.error('PDF_CLEANUP_DISABLED_INVALID_PRIVATE_STORAGE'); return false }
  started = true
  // Startup catch-up once after 04:00 KH, then daily. The database prevents
  // multiple claims on the same Cambodia date even across Render restarts.
  const schedule = delay => {
    const timer = setTimeout(async () => {
      try {
        const result = await runExpiredPdfCleanup({ db: supabase, bucket: storage.bucket,
          deleteObject: storage.deleteObject, logger })
        if (!result.skipped) logger.info('PDF_CLEANUP_DAILY_RESULT', result)
      } catch { logger.error('PDF_CLEANUP_DAILY_FAILED') }
      finally { schedule(delayToNextRun()) }
    }, delay)
    timer.unref?.()
  }
  const khHour = new Date(Date.now() + KH_OFFSET_MS).getUTCHours()
  schedule(khHour >= RUN_HOUR ? 60000 : delayToNextRun())
  return true
}
