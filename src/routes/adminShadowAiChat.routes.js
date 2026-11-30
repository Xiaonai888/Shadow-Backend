import express from 'express'
import {rateLimit,ipKeyGenerator} from 'express-rate-limit'
import {supabase} from '../config/supabase.js'
import {requireAdminPermission} from '../middleware/adminPermission.middleware.js'
import {createShadowAdminChatStore} from '../services/shadowAi/chat/shadowAdminChatStore.service.js'
import {pageQuery,newChat,chatPatch,projectName,feedback,uuid} from '../services/shadowAi/chat/shadowAdminChatInput.js'
const router=express.Router()
const store=createShadowAdminChatStore({db:supabase})
const guard=(limit,keyGenerator)=>rateLimit({windowMs:60000,limit,keyGenerator,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'SHADOW_AI_CHAT_RATE_LIMITED',message:'Too many chat requests.'}})
const edge=guard(90,req=>ipKeyGenerator(req.ip))
const reads=guard(60,req=>String(req.admin.admin_id))
const writes=guard(20,req=>String(req.admin.admin_id))
router.use((req,res,next)=>{res.set('Cache-Control','private, no-store');res.set('Vary','Authorization');next()})
router.use(edge,requireAdminPermission('system_control.manage'))
const handle=fn=>async(req,res)=>{try{return res.json({ok:true,...await fn(req,String(req.admin.admin_id))})}catch(e){const known=/^SHADOW_AI_CHAT_[A-Z_]+$/.test(String(e?.code||''))&&Number.isInteger(e.statusCode)&&e.statusCode>=400&&e.statusCode<600;return res.status(known?e.statusCode:503).json({ok:false,code:known?e.code:'SHADOW_AI_CHAT_UNAVAILABLE',message:known?e.message:'Chat service unavailable.'})}}
router.get('/projects',reads,handle((req,id)=>store.listProjects(id,pageQuery(req.query,'projects'))))
router.post('/projects',writes,handle((req,id)=>store.createProject(id,projectName(req.body))))
router.patch('/projects/:id',writes,handle((req,id)=>store.updateProject(id,uuid(req.params.id),projectName(req.body))))
router.get('/conversations',reads,handle((req,id)=>store.listChats(id,pageQuery(req.query,'chats'))))
router.post('/conversations',writes,handle((req,id)=>store.createChat(id,newChat(req.body))))
router.patch('/conversations/:id',writes,handle((req,id)=>store.updateChat(id,uuid(req.params.id),chatPatch(req.body))))
router.delete('/conversations/:id',writes,handle((req,id)=>store.deleteChat(id,uuid(req.params.id))))
router.get('/conversations/:id/messages',reads,handle((req,id)=>store.listMessages(id,uuid(req.params.id),pageQuery(req.query,'messages'))))
router.put('/conversations/:id/messages/:messageId/feedback',writes,handle((req,id)=>store.feedback(id,uuid(req.params.id),uuid(req.params.messageId),feedback(req.body))))
export default router
