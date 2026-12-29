import express from 'express'
import { requireUser } from '../middleware/user.middleware.js'
import { supabase } from '../config/supabase.js'
import { createDailySpinRuntime } from '../dailySpin/dailySpinRuntime.js'
import { createDailySpinHandlers } from '../dailySpin/dailySpinHandlers.js'

// Reuse the existing authenticated reader identity and Supabase service client.
// Do NOT mount under the legacy /api/spin path (that is a different game).
const router = express.Router()
const runtime = createDailySpinRuntime(supabase)
const handlers = createDailySpinHandlers({
  runtime,
  getUserId: (req) => String(req.user?.user_id || req.user?.id || '').trim(),
})

router.get('/status', requireUser, handlers.status)
router.post('/claim', requireUser, handlers.claim)

export default router
