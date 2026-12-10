import express from 'express'
import { rateLimit, ipKeyGenerator } from 'express-rate-limit'
import { requireUser } from '../middleware/user.middleware.js'
import * as structures from '../services/characterRelationships/structures.service.js'
import * as members from '../services/characterRelationships/members.service.js'
import * as graph from '../services/characterRelationships/graph.service.js'
import * as purchases from '../services/characterRelationships/purchases.service.js'
import * as labels from '../services/characterRelationships/labels.service.js'

import workspaceOwnerRoutes from '../services/characterRelationships/workspaceOwnerRoutes.js'
const router = express.Router()
const options = { windowMs: 60000, standardHeaders: 'draft-8', legacyHeaders: false,
  message: { ok: false, code: 'CR_RATE_LIMITED', message: 'Too many requests. Please retry shortly.' } }
const keyGenerator = req => String(req.user?.user_id ?? ipKeyGenerator(req.ip))
const ip = rateLimit({ ...options, limit: 120 })
const account = rateLimit({ ...options, limit: 60, keyGenerator })
const write = rateLimit({ ...options, limit: 20, keyGenerator })
const pay = rateLimit({ ...options, limit: 5, keyGenerator })
const handle = fn => async (req, res) => {
  try { res.json(await fn(req, String(req.user?.user_id ?? ''))) }
  catch (error) {
    const known = [400, 401, 402, 403, 404, 409, 429, 503].includes(error?.statusCode) && typeof error?.code === 'string'
    if (!known || error.statusCode >= 500) console.error('[character-relationships-owner]', error?.code || 'UNKNOWN')
    res.status(known ? error.statusCode : 503).json({ ok: false, code: known ? error.code : 'CR_SERVICE_UNAVAILABLE', message: known ? error.message : 'Relationship service is unavailable.' })
  }
}
router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); res.set('X-Robots-Tag', 'noindex, noimageindex'); next() })
router.use(ip, requireUser, account)
router.use('/workspace', workspaceOwnerRoutes)
router.get('/structures', handle((r,u) => structures.listStructures(u, r.query)))
router.post('/structures', write, handle((r,u) => structures.createStructure(u, r.body)))
router.get('/structures/:id', handle((r,u) => structures.getStructure(u, r.params.id)))
router.put('/structures/:id', write, handle((r,u) => structures.updateStructure(u, r.params.id, r.body)))
router.delete('/structures/:id', write, handle((r,u) => structures.deleteStructure(u, r.params.id, r.body)))
router.get('/characters/search', handle((r,u) => graph.searchCharacters(u, r.query)))
router.post('/structures/:id/graph', handle((r,u) => graph.ownerGraph(u, r.params.id, r.body ?? {})))
router.get('/structures/:id/members', handle((r,u) => members.listMembers(u, r.params.id, r.query)))
router.post('/structures/:id/members', write, handle((r,u) => members.addMember(u, r.params.id, r.body)))
router.put('/structures/:id/members/:characterId', write, handle((r,u) => members.editMember(u, r.params.id, r.params.characterId, r.body)))
router.delete('/structures/:id/members/:characterId', write, handle((r,u) => members.removeMember(u, r.params.id, r.params.characterId, r.body)))
router.post('/structures/:id/members/:characterId/move', write, handle((r,u) => members.moveBranch(u, r.params.id, r.params.characterId, r.body)))
router.get('/structures/:id/members/:characterId/connections', handle((r,u) => members.listConnections(u, r.params.id, r.params.characterId)))
router.post('/structures/:id/connections', write, handle((r,u) => members.connectMember(u, r.params.id, r.body)))
router.put('/structures/:id/connections/:connectionId', write, handle((r,u) => members.editConnection(u, r.params.id, r.params.connectionId, r.body)))
router.delete('/structures/:id/connections/:connectionId', write, handle((r,u) => members.disconnectMember(u, r.params.id, r.params.connectionId, r.body)))
router.get('/purchase-info', handle((r,u) => purchases.purchaseInfo(u)))
router.post('/purchase', pay, write, handle((r,u) => purchases.purchaseSlot(u, r.body)))
router.get('/labels', handle((r,u) => labels.listLabels(u, r.query)))
router.post('/labels', write, handle((r,u) => labels.addLabel(u, r.body)))
router.put('/labels/:id', write, handle((r,u) => labels.editLabel(u, r.params.id, r.body)))
router.delete('/labels/:id', write, handle((r,u) => labels.deleteLabel(u, r.params.id)))
export default router
