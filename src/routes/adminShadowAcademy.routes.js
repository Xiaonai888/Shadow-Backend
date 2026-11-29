import express from 'express'
import { rateLimit,ipKeyGenerator } from 'express-rate-limit'
import { requireAdminPermission } from '../middleware/adminPermission.middleware.js'
import { invalidAcademyReview } from '../services/shadowAi/academy/shadowAcademyReviewRpc.js'

const guard=(limit,keyGenerator)=>rateLimit({windowMs:60000,limit,keyGenerator,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'SHADOW_AI_ACADEMY_RATE_LIMITED'}})
const owner=(req,res,next)=>req.admin?.role==='owner'?next():res.status(403).json({ok:false,code:'SHADOW_AI_ACADEMY_OWNER_REQUIRED'})
const handle=fn=>async(req,res)=>{
 try{return res.json({ok:true,...await fn(req)})}
 catch(e){
  const known=/^SHADOW_AI_ACADEMY_[A-Z0-9_]{1,80}$/u.test(String(e?.code??''))&&Number.isInteger(e?.statusCode)&&e.statusCode>=400&&e.statusCode<600
  if(!known&&!(e instanceof TypeError))console.error('SHADOW_AI_ACADEMY_ADMIN_FAILED',String(e?.name??'Error'))
  return res.status(known?e.statusCode:e instanceof TypeError?400:503).json({ok:false,code:known?e.code:e instanceof TypeError?'SHADOW_AI_ACADEMY_INVALID':'SHADOW_AI_ACADEMY_UNAVAILABLE'})
 }
}
const optional=v=>{if(v===undefined)return null;if(typeof v!=='string'||!v||v.length>128)throw invalidAcademyReview();return v}
const integer=(v,fallback=null)=>{if(v===undefined)return fallback;if(typeof v!=='string'||!/^\d{1,10}$/u.test(v)||!Number.isSafeInteger(Number(v)))throw invalidAcademyReview();return Number(v)}
const page=req=>({after:optional(req.query.after),limit:integer(req.query.limit,10)})
const body=(req,keys)=>{const v=req.body;if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))throw invalidAcademyReview();return v}
export function createAdminShadowAcademyRouter({runtime,management,health}={}){
 if(!runtime?.adaptive||!management||typeof health?.read!=='function')throw new TypeError('Academy runtime and management required')
 const router=express.Router(),edge=guard(30,req=>ipKeyGenerator(req.ip)),reads=guard(15,req=>String(req.admin.admin_id)),writes=guard(5,req=>String(req.admin.admin_id))
 const auth=requireAdminPermission('system_control.manage')
 const get=(path,fn)=>router.get(path,edge,auth,owner,reads,handle(fn))
 const post=(path,fn)=>router.post(path,edge,auth,owner,writes,handle(fn))
 const put=(path,fn)=>router.put(path,edge,auth,owner,writes,handle(fn))
 const k=runtime.knowledgeStore
 router.use((req,res,next)=>{res.set('Cache-Control','private, no-store');res.vary('Authorization');next()})
 get('/overview',()=>management.overview())
 get('/health',req=>health.read({days:integer(req.query.days,7)}))
 get('/curriculum',()=>management.curriculum())
 get('/personality',()=>runtime.adaptive.readPersonality())
 put('/personality',req=>runtime.adaptive.savePersonality(String(req.admin.admin_id),body(req,['expectedRevision','settings'])))
 get('/assessments',async()=>({rows:await runtime.adaptive.listAssessments()}))
 post('/assessments',req=>runtime.adaptive.recordAssessment(String(req.admin.admin_id),body(req,['skill','checks','expectedRevision'])))
 get('/queue',req=>management.listQueue({...page(req),status:optional(req.query.status)}))
 get('/learning/history',req=>management.learningHistory({before:optional(req.query.before),limit:integer(req.query.limit,10)}))
 get('/knowledge',req=>k.list(page(req)))
 get('/knowledge/:id/history',req=>management.sourceHistory(req.params.id,{before:integer(req.query.before),limit:integer(req.query.limit,10)}))
 get('/knowledge/:id',req=>k.read(req.params.id,integer(req.query.version)))
 post('/knowledge',req=>k.create(String(req.admin.admin_id),req.body))
 put('/knowledge/:id',req=>{const v=body(req,['expected_version','source']);return k.replace(String(req.admin.admin_id),req.params.id,v.expected_version,v.source)})
 post('/knowledge/:id/remove',req=>k.remove(String(req.admin.admin_id),req.params.id,body(req,['expected_version']).expected_version))
 post('/knowledge/:id/rollback',req=>management.rollbackSource(String(req.admin.admin_id),req.params.id,body(req,['expected_version','source_version'])))
 get('/review',req=>runtime.review.list({...page(req),status:optional(req.query.status)??'pending_review'}))
 post('/review',req=>runtime.review.review(String(req.admin.admin_id),body(req,['expected','action','profiles'])))
 post('/test/knowledge',req=>runtime.previewKnowledge(body(req,['message','language'])))
 post('/test/chat',req=>runtime.respond(body(req,['message','language','variant','storyLanguage','storyId'])))
 post('/test/intelligence',()=>runtime.testIntelligence())
 get('/story-memory/:id/revision',async req=>({revision:await runtime.storyMemory.revision(req.params.id)}))
 post('/story-memory/publish',req=>runtime.storyMemory.publish(String(req.admin.admin_id),body(req,['storyId','sourceVersion','expectedRevision','summary','reviewedForReader','spoilerFree'])))
 post('/story-memory/revoke',req=>runtime.storyMemory.revoke(String(req.admin.admin_id),body(req,['storyId','expectedRevision'])))
 return router
}
