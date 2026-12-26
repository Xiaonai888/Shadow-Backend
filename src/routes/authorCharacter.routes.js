import express from 'express'
import { rateLimit, ipKeyGenerator } from 'express-rate-limit'
import { requireUser } from '../middleware/user.middleware.js'
import { listCharacters, createCharacter, updateCharacter, deleteCharacter, readCharacterProfileRelationships } from '../services/authorCharacter.service.js'
import { getCharacterPurchaseInfo, purchaseCharacterSlots } from '../services/authorCharacterPurchase.service.js'
import { getCharacterStoryChoices } from '../services/authorCharacterRelatedStory.service.js'
import { decorateAuthorizedCharacterMedia } from '../services/authorCharacterPrivateMedia.service.js'
import { wakeCharacterSeoPublisher } from '../services/authorCharacterSeoPublisher.service.js'
import {
  listCharacterTrash,
  moveCharacterToTrash,
  restoreCharacterFromTrash,
  hideCharacterFromTrash
} from '../services/authorCharacterTrash.service.js'

const router = express.Router()
const rateLimitMessage = { ok: false, code: 'CHARACTER_RATE_LIMITED', message: 'Too many requests. Please retry shortly.' }
const common = { windowMs: 60000, standardHeaders: 'draft-8', legacyHeaders: false, message: rateLimitMessage }
const keyGenerator = req => String(req.user?.user_id || ipKeyGenerator(req.ip))
const preAuthIpLimiter = rateLimit({ ...common, limit: 120 })
const userLimiter = rateLimit({ ...common, limit: 60, keyGenerator })
const writeLimiter = rateLimit({ ...common, limit: 10, keyGenerator })
const noStore = (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next() }
const handle = fn => async (req, res) => {
  try { res.json(await fn(req)) }
  catch (error) {
    const value = Number(error?.statusCode)
    const status = Number.isInteger(value) && value >= 400 && value <= 599 ? value : 500
    if (status >= 500) console.error('[author-character-route]', error?.code || 'UNKNOWN')
    res.status(status).json({ ok: false, code: error?.code || 'CHARACTER_SERVICE_ERROR', message: status === 500 ? 'Character request failed.' : error.message })
  }
}
async function listWithWallet(req) {
  const userId = req.user?.user_id
  const result = await listCharacters(userId, req.query)
  const quota = { ...result.quota }
  delete quota.unit_price_cents
  try { Object.assign(quota, await getCharacterPurchaseInfo(userId)) }
  catch (error) {
    if (error?.code !== 'CHARACTER_WALLET_UNAVAILABLE') throw error
    Object.assign(quota, { unit_price_diamonds: 10, diamond_balance: null, purchase_enabled: false, wallet_unavailable: true })
  }
  // The owner RPC already checked ownership. Keep stable references for the editor.
  const items = await Promise.all(result.items.map(row => decorateAuthorizedCharacterMedia(row, { owner: true, detail: true })))
  return { ...result, quota, items }
}
router.use(noStore)
router.use((req, res, next) => {
  const isCharacterMutation =
    (req.method === 'POST' && req.path === '/me') ||
    (
      ['PUT', 'DELETE'].includes(req.method) &&
      /^\/me\/[^/]+\/?$/.test(req.path)
    )

  if (isCharacterMutation) {
    res.once('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        wakeCharacterSeoPublisher()
      }
    })
  }

  next()
})
router.get('/me', preAuthIpLimiter, requireUser, userLimiter, handle(listWithWallet))
router.get('/me/:id/profile-relationships', preAuthIpLimiter, requireUser, userLimiter, handle(req => readCharacterProfileRelationships(req.user?.user_id, req.params.id)))
router.get('/me/story-choices', preAuthIpLimiter, requireUser, userLimiter, handle(req => getCharacterStoryChoices(req.user?.user_id, req.query)))
router.post('/me/slots/purchase', preAuthIpLimiter, requireUser, userLimiter, writeLimiter, handle(req => purchaseCharacterSlots(req.user?.user_id, req.body)))
router.post('/me', preAuthIpLimiter, requireUser, userLimiter, writeLimiter, handle(req => createCharacter(req.user?.user_id, req.body)))
router.put('/me/:id', preAuthIpLimiter, requireUser, userLimiter, writeLimiter, handle(req => updateCharacter(req.user?.user_id, req.params.id, req.body)))
router.get('/me/trash', preAuthIpLimiter, requireUser, userLimiter, handle(req => listCharacterTrash(req.user?.user_id, req.query)))

router.delete('/me/:id', preAuthIpLimiter, requireUser, userLimiter, writeLimiter, handle(req => moveCharacterToTrash(req.user?.user_id, req.params.id)))

router.post('/me/trash/:id/restore', preAuthIpLimiter, requireUser, userLimiter, writeLimiter, handle(req => restoreCharacterFromTrash(req.user?.user_id, req.params.id, req.body)))

router.post('/me/trash/:id/hide', preAuthIpLimiter, requireUser, userLimiter, writeLimiter, handle(req => hideCharacterFromTrash(req.user?.user_id, req.params.id, req.body)))
export default router
