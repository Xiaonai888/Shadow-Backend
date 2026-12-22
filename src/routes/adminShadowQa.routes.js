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

import { createKnowledgeBatchReview } from '../services/shadowAi/knowledge/shadowKnowledgeBatchReview.js'
import { shadowQaScopedKey, sameShadowQaAnswer, normalizeShadowQaSnapshot, SHADOW_QA_LIMITS } from '../services/shadowAi/knowledge/shadowQaKnowledge.js'

const guard = createKnowledgeWorkGuard()
const files = createKnowledgeFileRuntime({files:createShadowKnowledgeWordFiles({db:supabase}),guard})
const folders = createShadowKnowledgeFolders({db:supabase})
const folderRuntime = {...folders, async remove(...args){files.invalidate();try{return await folders.remove(...args)}finally{files.invalidate()}}}
const preview = createStoredWordPreview({db:supabase,management:shadowQaInstance.management})

const router = registerShadowQaRoutes({router:express.Router(),rateLimit,ipKeyGenerator,requireAdminPermission,handlers:shadowQaInstance.handlers})

registerShadowKnowledgeFolderRoutes({router,rateLimit,ipKeyGenerator,requireAdminPermission,folders:folderRuntime})

registerShadowKnowledgeWordRoutes({router,rateLimit,ipKeyGenerator,requireAdminPermission,files})

registerStoredWordPreview({router,rateLimit,ipKeyGenerator,requireAdminPermission,preview:(...args)=>guard.run(()=>preview(...args))})

const batchReview = createKnowledgeBatchReview({readSnapshot:()=>shadowQaInstance.management.read(),previewStored:preview,keyOf:e=>shadowQaScopedKey(e.scope,e.language,e.question),sameAnswer:sameShadowQaAnswer,normalizeSnapshot:normalizeShadowQaSnapshot,limits:SHADOW_QA_LIMITS})
router.post('/folders/:id/files/batch-preview',rateLimit({windowMs:60000,limit:3,keyGenerator:req=>ipKeyGenerator(req.ip)}),requireAdminPermission('system_control.manage'),async(req,res)=>{
 res.set('Cache-Control','private, no-store');res.set('Vary','Authorization')
 if(!req.admin?.admin_id)return res.status(401).json({ok:false,code:'SHADOW_AI_QA_ADMIN_REQUIRED'})
 const b=req.body
 if(!req.is('application/json')||Object.keys(req.query||{}).length||!b||Object.keys(b).length!==4||!['ids','scope','language','expected_version'].every(k=>Object.hasOwn(b,k))||Buffer.byteLength(JSON.stringify(b))>2048)return res.status(400).json({ok:false,code:'SHADOW_AI_QA_INVALID'})
 try{return res.json({...await guard.run(()=>batchReview({...b,folder:req.params.id})),ok:true})}catch(e){const status=e.statusCode;return res.status([400,404,409,422,429].includes(status)?status:e instanceof TypeError?400:503).json({ok:false,code:status===409?'SHADOW_AI_QA_CONFLICT':status===429?'SHADOW_AI_QA_BUSY':e instanceof TypeError?'SHADOW_AI_QA_INVALID':/^SHADOW_AI_QA_[A-Z0-9_]+$/.test(e.code||'')?e.code:'SHADOW_AI_QA_UNAVAILABLE'})}
})
export default router
