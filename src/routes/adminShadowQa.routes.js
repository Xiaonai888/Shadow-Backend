import express from 'express'
import { rateLimit,ipKeyGenerator } from 'express-rate-limit'
import { requireAdminPermission } from '../middleware/adminPermission.middleware.js'
import { shadowQaInstance } from '../services/shadowAi/knowledge/shadowQaInstance.service.js'
import { registerShadowQaRoutes } from '../services/shadowAi/knowledge/shadowQaRouteConfig.js'
import { supabase } from '../config/supabase.js'
import { createShadowKnowledgeFolders } from '../services/shadowAi/knowledge/shadowKnowledgeFolders.service.js'
import { registerShadowKnowledgeFolderRoutes } from '../services/shadowAi/knowledge/shadowKnowledgeFolderRoutes.js'

import { createShadowKnowledgeWordFiles, registerShadowKnowledgeWordRoutes } from '../services/shadowAi/knowledge/shadowKnowledgeWordFiles.service.js'

import { createStoredWordPreview, registerStoredWordPreview } from '../services/shadowAi/knowledge/shadowKnowledgeStoredPreview.js'

import { createKnowledgeFileRuntime } from '../services/shadowAi/knowledge/shadowKnowledgeFileRuntime.js'
import { createKnowledgeWorkGuard } from '../services/shadowAi/knowledge/shadowKnowledgeWorkGuard.js'

const guard = createKnowledgeWorkGuard()
const files = createKnowledgeFileRuntime({files:createShadowKnowledgeWordFiles({db:supabase}),guard})
const folders = createShadowKnowledgeFolders({db:supabase})
const folderRuntime = {...folders, async remove(...args){files.invalidate();try{return await folders.remove(...args)}finally{files.invalidate()}}}
const preview = createStoredWordPreview({db:supabase,management:shadowQaInstance.management})

const router = registerShadowQaRoutes({router:express.Router(),rateLimit,ipKeyGenerator,requireAdminPermission,handlers:shadowQaInstance.handlers})

registerShadowKnowledgeFolderRoutes({router,rateLimit,ipKeyGenerator,requireAdminPermission,folders:folderRuntime})

registerShadowKnowledgeWordRoutes({router,rateLimit,ipKeyGenerator,requireAdminPermission,files})

registerStoredWordPreview({router,rateLimit,ipKeyGenerator,requireAdminPermission,preview:(...args)=>guard.run(()=>preview(...args))})

export default router
