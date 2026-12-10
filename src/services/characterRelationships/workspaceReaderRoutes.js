import express from 'express'
import { workspaceCovers } from './workspaceCover.service.js'
import { workspaceGate, workspaceHandle as h, structureIds } from './workspaceRouteHandlers.js'
// Mount AFTER requireUser in the existing reader router, not in an anonymous router.
// Reader mode is fixed here. SQL filters private/deleted maps and inactive authors.
// Draft, upload and owner-avatar endpoints are intentionally absent.
const router=express.Router()
router.use(workspaceGate)
router.post('/covers',h((r,u)=>workspaceCovers.reader(u,structureIds(r.body))))
export default router
