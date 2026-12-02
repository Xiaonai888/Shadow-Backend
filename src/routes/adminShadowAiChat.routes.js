import express from 'express'
import {rateLimit,ipKeyGenerator} from 'express-rate-limit'
import {supabase} from '../config/supabase.js'
import {requireAdminPermission} from '../middleware/adminPermission.middleware.js'
import {createShadowAdminChatStore} from '../services/shadowAi/chat/shadowAdminChatStore.service.js'
import {pageQuery,newChat,chatPatch,projectName,feedback,uuid,sendInput} from '../services/shadowAi/chat/shadowAdminChatInput.js'
import {shadowAdminChatSend} from '../services/shadowAi/chat/shadowAdminChatInstance.service.js'
import {createShadowAiSafetyObservation} from '../services/shadowAi/safety/shadowAiSafetyObservation.service.js'
import {shadowAiSafetyMonitor} from './adminShadowAiSafety.routes.js'
const observe=createShadowAiSafetyObservation({monitor:shadowAiSafetyMonitor})
const router=express.Router()
const store=createShadowAdminChatStore({db:supabase})
const guardOptions={windowMs:60000,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'SHADOW_AI_CHAT_RATE_LIMITED',message:'Too many chat requests.'}}
const edge=rateLimit({...guardOptions,limit:90,keyGenerator:req=>ipKeyGenerator(req.ip)})
const reads=rateLimit({...guardOptions,limit:60,keyGenerator:req=>String(req.admin.admin_id)})
const writes=rateLimit({...guardOptions,limit:20,keyGenerator:req=>String(req.admin.admin_id)})
router.use((req,res,next)=>{res.set('Cache-Control','private, no-store');res.set('Vary','Authorization');next()})
const handle=fn=>async(req,res)=>{try{return res.json({ok:true,...await fn(req,String(req.admin.admin_id))})}catch(e){const known=/^SHADOW_AI_CHAT_[A-Z_]+$/.test(String(e?.code||''))&&Number.isInteger(e.statusCode)&&e.statusCode>=400&&e.statusCode<600;return res.status(known?e.statusCode:503).json({ok:false,code:known?e.code:'SHADOW_AI_CHAT_UNAVAILABLE',message:known?e.message:'Chat service unavailable.'})}}
router.get('/projects',edge,requireAdminPermission('system_control.manage'),reads,handle((req,id)=>store.listProjects(id,pageQuery(req.query,'projects'))))
router.post('/projects',edge,requireAdminPermission('system_control.manage'),writes,handle((req,id)=>store.createProject(id,projectName(req.body))))
router.patch('/projects/:id',edge,requireAdminPermission('system_control.manage'),writes,handle((req,id)=>store.updateProject(id,uuid(req.params.id),projectName(req.body))))
router.get('/conversations',edge,requireAdminPermission('system_control.manage'),reads,handle((req,id)=>store.listChats(id,pageQuery(req.query,'chats'))))
router.post('/conversations',edge,requireAdminPermission('system_control.manage'),writes,handle((req,id)=>store.createChat(id,newChat(req.body))))
router.patch('/conversations/:id',edge,requireAdminPermission('system_control.manage'),writes,handle((req,id)=>store.updateChat(id,uuid(req.params.id),chatPatch(req.body))))
router.delete('/conversations/:id',edge,requireAdminPermission('system_control.manage'),writes,handle((req,id)=>store.deleteChat(id,uuid(req.params.id))))
router.get('/conversations/:id/messages',edge,requireAdminPermission('system_control.manage'),reads,handle((req,id)=>store.listMessages(id,uuid(req.params.id),pageQuery(req.query,'messages'))))
router.post('/conversations/:id/messages',edge,requireAdminPermission('system_control.manage'),writes,handle(async(req,id)=>{
  const chatId=uuid(req.params.id),input=sendInput(req.body)
  const result=await shadowAdminChatSend(id,chatId,input,{admin_id:id,role:req.admin.role})
  await observe({audience:'admin',requestId:result.messages[0].id,text:input.text,language:input.settings.language})
  return result
}))
router.delete('/conversations/:id/messages/:messageId',edge,requireAdminPermission('system_control.manage'),writes,handle((req,id)=>store.deleteMessage(id,uuid(req.params.id),uuid(req.params.messageId))))
router.put('/conversations/:id/messages/:messageId/feedback',edge,requireAdminPermission('system_control.manage'),writes,handle((req,id)=>store.feedback(id,uuid(req.params.id),uuid(req.params.messageId),feedback(req.body))))
export default router
