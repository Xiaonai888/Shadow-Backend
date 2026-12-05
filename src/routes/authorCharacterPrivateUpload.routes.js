import express from 'express'
import jwt from 'jsonwebtoken'
import { rateLimit, ipKeyGenerator } from 'express-rate-limit'
import { supabase } from '../config/supabase.js'
import { requireUser } from '../middleware/user.middleware.js'
import { assertCharacterStagingAvailable } from '../services/authorCharacterMedia.service.js'
import { privateCharacterMediaEnabled,newPrivateCharacterTempKey,newPrivateCharacterObjectKey,presignPrivateCharacterUpload,finalizePrivateCharacterCopy,deletePrivateCharacterObject,characterMediaGrant } from '../services/authorCharacterPrivateMedia.service.js'
import { uploadSpec,validateUploadClaims,validateGrantRefs,authorizeGrantRows,UPLOAD_AUD,UPLOAD_ISSUER,UPLOAD_SECONDS } from '../services/authorCharacterPrivateUploadPolicy.service.js'
import { parseObjectRef } from '../../cloudflare/character-media/policy.mjs'

const router=express.Router()
const fail=(code,statusCode=503)=>Object.assign(new Error('Character media request failed.'),{code,statusCode})
const common={windowMs:60000,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'CHARACTER_MEDIA_RATE_LIMIT',message:'Too many requests. Please retry shortly.'}}
const ipLimit=rateLimit({...common,limit:60})
const userKey=req=>String(req.user?.user_id||ipKeyGenerator(req.ip))
const uploadLimit=rateLimit({...common,limit:30,keyGenerator:userKey})
const grantLimit=rateLimit({...common,limit:30,keyGenerator:userKey})
const activeFinalizations=new Set()
router.use((_req,res,next)=>{res.set('Cache-Control','private, no-store');res.set('X-Robots-Tag','noindex, noimageindex');next()})
function ready(_req,res,next){if(!privateCharacterMediaEnabled()||!process.env.JWT_SECRET)return res.status(503).json({ok:false,code:'CHARACTER_PRIVATE_MEDIA_NOT_ENABLED'});next()}
const handle=fn=>async(req,res)=>{try{await fn(req,res)}catch(e){const status=[400,401,403,404,409,413,415,429,503].includes(e?.statusCode)?e.statusCode:503;if(status===503)console.error('[character-private-upload]',e?.code||e?.name||'ERROR');res.status(status).json({ok:false,code:status===503?'CHARACTER_MEDIA_UNAVAILABLE':e.code,message:'Character media request failed. Please retry.'})}}
async function author(req){
 const owner=req.user?.user_id==null?'':String(req.user.user_id)
 if(!owner)throw fail('LOGIN_REQUIRED',401)
 const {data,error}=await supabase.from('author_pages').select('id').eq('user_id',owner).eq('status','active').maybeSingle()
 if(error)throw error
 if(!data?.id)throw fail('CHARACTER_AUTHOR_REQUIRED',403)
 return {owner,authorId:String(data.id)}
}
async function register({authorId,ref,objectKey,kind,bytes}){
 let response
 try{response=await supabase.rpc('author_character_register_media_v2',{p_author_id:authorId,p_url:ref,p_object_key:objectKey,p_kind:kind,p_bytes:bytes})}catch(e){response={error:e}}
 if(!response.error&&response.data?.ok===true&&response.data.url===ref)return
 // Do not remove a possibly committed object after an ambiguous RPC result.
 let check
 try{check=await supabase.from('author_character_media').select('url,object_key,author_id,kind,bytes,state').eq('object_key',objectKey).maybeSingle()}catch(e){check={error:e}}
 const row=check.data
 if(!check.error&&row?.url===ref&&row.object_key===objectKey&&String(row.author_id)===authorId&&row.kind===kind&&row.bytes===bytes&&['staged','attached'].includes(row.state))return
 const codes={CHARACTER_MEDIA_STAGE_FULL:429,CHARACTER_AUTHOR_REQUIRED:403,CHARACTER_INVALID_MEDIA:400}
 const known=response.error?.message
 const e=Object.hasOwn(codes,known)?fail(known,codes[known]):fail('CHARACTER_MEDIA_UNAVAILABLE')
 // Only a definite DB rejection with an absent row permits rollback. Otherwise retain for reconciliation.
 e.preserve=Boolean(check.error||row||!Object.hasOwn(codes,known));throw e
}
router.post('/init',ipLimit,ready,requireUser,uploadLimit,handle(async(req,res)=>{
 const {kind,size}=uploadSpec(req.body),{owner,authorId}=await author(req)
 await assertCharacterStagingAvailable(authorId)
 const tempKey=newPrivateCharacterTempKey(authorId,kind)
 const upload_url=await presignPrivateCharacterUpload(tempKey,size)
 const upload_token=jwt.sign({v:1,owner,authorId,kind,size,tempKey},process.env.JWT_SECRET,{audience:UPLOAD_AUD,issuer:UPLOAD_ISSUER,expiresIn:UPLOAD_SECONDS,algorithm:'HS256'})
 res.status(201).json({ok:true,upload_url,upload_token,expires_in_seconds:300,required_headers:{'Content-Type':'image/webp','Cache-Control':'private, no-store'}})
}))
router.post('/finalize',ipLimit,ready,requireUser,uploadLimit,handle(async(req,res)=>{
 const {owner,authorId}=await author(req)
 let decoded;try{decoded=jwt.verify(String(req.body?.upload_token||''),process.env.JWT_SECRET,{algorithms:['HS256'],audience:UPLOAD_AUD,issuer:UPLOAD_ISSUER})}catch{throw fail('CHARACTER_MEDIA_UPLOAD_TOKEN_INVALID',400)}
 const {kind,size,tempKey}=validateUploadClaims(decoded,owner,authorId)
 if(activeFinalizations.has(tempKey))throw fail('CHARACTER_MEDIA_UPLOAD_IN_PROGRESS',409)
 activeFinalizations.add(tempKey)
 let finalKey='',registered=false
 try{
  await assertCharacterStagingAvailable(authorId)
  finalKey=newPrivateCharacterObjectKey(authorId,kind)
  const copied=await finalizePrivateCharacterCopy({tempKey,finalKey,expectedBytes:size})
  await register({authorId,ref:copied.ref,objectKey:finalKey,kind,bytes:size});registered=true
  await deletePrivateCharacterObject(tempKey).catch(()=>{})
  const media=await characterMediaGrant(copied.ref,kind)
  res.status(201).json({ok:true,image_url:copied.ref,imageUrl:copied.ref,media})
 }catch(e){
  // If registration was ambiguous, keep the final object, never break a committed DB reference.
  if(finalKey&&!registered&&!e.preserve)await deletePrivateCharacterObject(finalKey).catch(()=>{})
  throw e
 }finally{activeFinalizations.delete(tempKey)}
}))
router.post('/grants',ipLimit,ready,requireUser,grantLimit,handle(async(req,res)=>{
 const refs=validateGrantRefs(req.body?.refs),{authorId}=await author(req)
 const {data,error}=await supabase.from('author_character_media').select('url,object_key,author_id,kind,state').eq('author_id',authorId).in('state',['staged','attached']).in('url',refs)
 if(error)throw error
 const rows=authorizeGrantRows(refs,data,authorId)
 const items=await Promise.all(rows.map(async row=>{
  const parsed=parseObjectRef(row.url,process.env.R2_PUBLIC_URL||'')
  if(!parsed||parsed.key!==row.object_key)throw fail('CHARACTER_MEDIA_NOT_FOUND',404)
  return {ref:row.url,media:await characterMediaGrant(row.url,row.kind)}
 }))
 res.json({ok:true,items})
}))
export default router
