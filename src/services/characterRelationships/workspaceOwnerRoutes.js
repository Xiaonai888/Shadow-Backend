import express from 'express'
import { workspaceDrafts } from './workspaceDraft.service.js'
import { publishWorkspace } from './workspacePublish.service.js'
import { workspaceCoverUploads, workspaceCovers } from './workspaceCover.service.js'
import { workspaceBase } from './workspaceBase.service.js'
import { workspaceAvatars } from './workspaceAvatars.service.js'
import { workspaceGate, workspaceHandle as h, workspaceLimit, structureIds } from './workspaceRouteHandlers.js'

// Mount as router.use('/workspace', workspaceOwnerRoutes) AFTER requireUser.
// No routes accept binary bodies; only R2 receives image bytes.
const router=express.Router(),write=workspaceLimit(20),upload=workspaceLimit(12),publish=workspaceLimit(5)
router.use(workspaceGate)
router.get('/drafts',h((r,u)=>workspaceDrafts.list(u,r.query)))
router.get('/drafts/:id',h((r,u)=>workspaceDrafts.get(u,r.params.id)))
router.get('/structures/:id/draft',h((r,u)=>workspaceDrafts.find(u,r.params.id)))
router.put('/drafts/:id',write,h((r,u)=>workspaceDrafts.put(u,r.params.id,r.body)))
router.delete('/drafts/:id',write,h((r,u)=>workspaceDrafts.discard(u,r.params.id,r.body)))
router.post('/drafts/:id/publish',publish,h((r,u)=>publishWorkspace(u,r.params.id,r.body)))
router.get('/structures/:id/base',h((r,u)=>workspaceBase(u,r.params.id,r.query)))
router.post('/avatars',h((r,u)=>workspaceAvatars(u,r.body)))
router.post('/cover/init',upload,h((r,u)=>workspaceCoverUploads.init(u,r.body)))
router.post('/cover/finalize',upload,h((r,u)=>workspaceCoverUploads.finalize(u,r.body)))
router.get('/cover/:id',h((r,u)=>workspaceCoverUploads.get(u,r.params.id)))
router.post('/covers',h((r,u)=>workspaceCovers.owner(u,structureIds(r.body))))
export default router
