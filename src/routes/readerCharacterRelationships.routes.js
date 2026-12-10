import express from 'express'
import { rateLimit, ipKeyGenerator } from 'express-rate-limit'
import { requireUser } from '../middleware/user.middleware.js'
import { readerMaps, readerGraph } from '../services/characterRelationships/graph.service.js'
import workspaceReaderRoutes from '../services/characterRelationships/workspaceReaderRoutes.js'
const router = express.Router()
const options = { windowMs: 60000, standardHeaders: 'draft-8', legacyHeaders: false,
  message: { ok: false, code: 'CR_RATE_LIMITED', message: 'Too many requests. Please retry shortly.' } }
const ip = rateLimit({ ...options, limit: 60 })
const account = rateLimit({ ...options, limit: 30, keyGenerator: req => String(req.user?.user_id ?? ipKeyGenerator(req.ip)) })
const handle = fn => async (req, res) => {
  try { res.json(await fn(req, String(req.user?.user_id ?? ''))) }
  catch (error) {
    const known = [400, 401, 403, 404, 429, 503].includes(error?.statusCode) && typeof error?.code === 'string'
    if (!known || error.statusCode >= 500) console.error('[character-relationships-reader]', error?.code || 'UNKNOWN')
    res.status(known ? error.statusCode : 503).json({ ok: false, code: known ? error.code : 'CR_SERVICE_UNAVAILABLE', message: known ? error.message : 'Relationship service is unavailable.' })
  }
}
// Graph POST is read-only; server selects reader mode, regardless of input.mode.
router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); res.set('X-Robots-Tag', 'noindex, noimageindex'); next() })
router.use(ip, requireUser, account)
router.use('/workspace', workspaceReaderRoutes)
router.get('/characters/:characterId/maps', handle((r,u) => readerMaps(u, r.params.characterId, r.query)))
router.post('/structures/:id/graph', handle((r,u) => readerGraph(u, r.params.id, r.body ?? {})))
export default router
