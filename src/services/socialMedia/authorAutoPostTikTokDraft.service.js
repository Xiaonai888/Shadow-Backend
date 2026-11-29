import {createHash} from 'node:crypto'
import {tikTokError,tikTokPublishId} from './authorAutoPostTikTokTransport.service.js'
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const fail=code=>{throw tikTokError(code)}
export function createAuthorTikTokDraft({request,verifiedMediaBase,consumeConsent,clock=Date.now}={}){
 if(![request,consumeConsent,clock].every(x=>typeof x==='function'))throw new TypeError('AUTHOR_AUTO_POST_TIKTOK_DEPENDENCIES')
 let base
 try{base=new URL(verifiedMediaBase);if(base.protocol!=='https:'||base.username||base.password||base.port||base.search||base.hash)throw new Error()}catch{throw new TypeError('AUTHOR_AUTO_POST_TIKTOK_VERIFIED_MEDIA_REQUIRED')}
 const prefix=base.pathname.replace(/\/+$/,'')+'/'
 function preview({authorId,connectionId,groupId,post}={}){
  if(![authorId,connectionId,groupId].every(x=>typeof x==='string'&&uuid.test(x))||typeof post?.title!=='string'||!post.title.trim()||post.title.length>90||typeof post.caption!=='string'||post.caption.length>4000||!Array.isArray(post.photos)||post.photos.length<1||post.photos.length>35)fail('AUTHOR_AUTO_POST_TIKTOK_PAYLOAD_LIMIT')
  const photos=post.photos.map(value=>{
   try{const u=new URL(value);if(typeof value!=='string'||value.length>4096||u.origin!==base.origin||!u.pathname.startsWith(prefix)||u.username||u.password||u.search||u.hash||! /\.(?:jpe?g|webp)$/i.test(u.pathname))throw new Error();return u.href}catch{fail('AUTHOR_AUTO_POST_TIKTOK_MEDIA_INVALID')}
  })
  if(new Set(photos).size!==photos.length)fail('AUTHOR_AUTO_POST_TIKTOK_MEDIA_DUPLICATE')
  const body={media_type:'PHOTO',post_mode:'MEDIA_UPLOAD',post_info:{title:post.title,description:post.caption},source_info:{source:'PULL_FROM_URL',photo_cover_index:0,photo_images:photos}}
  const payloadHash=createHash('sha256').update(JSON.stringify([authorId,connectionId,groupId,body])).digest('hex')
  return {authorId,connectionId,groupId,body,payloadHash}
 }
 return {preview,async submit({authorId,connectionId,groupId,post,token,consentId,check}={}){
  if(typeof consentId!=='string'||!uuid.test(consentId)||typeof check!=='function')fail('AUTHOR_AUTO_POST_TIKTOK_CONSENT_REQUIRED')
  const prepared=preview({authorId,connectionId,groupId,post})
  await check()
  const consent=await consumeConsent({authorId,connectionId,groupId,consentId,payloadHash:prepared.payloadHash})
  const now=clock()
  if(consent?.consumed!==true||!Number.isFinite(now)||!Number.isFinite(Date.parse(consent.expiresAt))||Date.parse(consent.expiresAt)<=now)fail('AUTHOR_AUTO_POST_TIKTOK_CONSENT_REQUIRED')
  const data=await request({operation:'upload',token,body:prepared.body})
  if(!tikTokPublishId(data.publish_id))throw tikTokError('AUTHOR_AUTO_POST_TIKTOK_OUTCOME_UNKNOWN',false)
  return {state:'submitted',publishId:data.publish_id}
 },async status({token,publishId}={}){
  if(!tikTokPublishId(publishId))fail('AUTHOR_AUTO_POST_TIKTOK_PUBLISH_ID_INVALID')
  const data=await request({operation:'status',token,body:{publish_id:publishId}})
  const states={PROCESSING_UPLOAD:'processing',PROCESSING_DOWNLOAD:'processing',SEND_TO_USER_INBOX:'awaiting_author',PUBLISH_COMPLETE:'published',FAILED:'failed'}
  if(!Object.hasOwn(states,data.status))throw tikTokError('AUTHOR_AUTO_POST_TIKTOK_STATUS_UNKNOWN')
  const ids=data.publicaly_available_post_id
  return {state:states[data.status],publishId,postIds:Array.isArray(ids)?ids.filter(x=>typeof x==='string'&&/^\d{1,40}$/.test(x)):[],...(data.status==='FAILED'?{errorCode:'AUTHOR_AUTO_POST_TIKTOK_PUBLISH_FAILED'}:{})}
 }}
}
