import {createAuthorTikTokDraft} from './authorAutoPostTikTokDraft.service.js'
import {autoPostId,autoPostError} from './authorAutoPostRpc.service.js'
const errCode=e=>typeof e?.code==='string'&&/^[A-Z0-9_]{1,100}$/.test(e.code)?e.code:'AUTHOR_AUTO_POST_TIKTOK_OUTCOME_UNKNOWN'
const binding=row=>({ownerType:'author',ownerId:row.author_id,platform:'tiktok',externalId:row.external_id})
export function createAuthorAutoPostTikTokConsent({store,vault,request,verifiedMediaBase,clock=Date.now}={}){
 if(![store?.stage,store?.read,store?.begin,store?.poll,store?.result,vault?.decrypt,request,clock].every(x=>typeof x==='function'))throw new TypeError('AUTHOR_AUTO_POST_TIKTOK_CONSENT_DEPENDENCIES')
 const make=consumeConsent=>createAuthorTikTokDraft({request,verifiedMediaBase,consumeConsent,clock})
 const draft=make(async()=>({consumed:false}))
 const preview=row=>draft.preview({authorId:row.author_id,connectionId:row.connection_id,groupId:row.group_id,post:row.payload})
 return {
  async stage({group,target,post}){
   const payload={title:post.title,caption:post.caption,photos:post.photos}
   const prepared=draft.preview({authorId:group.author_id,connectionId:target.connection_id,groupId:group.id,post:payload})
   return store.stage({group,target,post:payload,payloadHash:prepared.payloadHash})
  },
  async read(userId,groupId){
   const row=await store.read(userId,groupId),prepared=preview(row)
   if(prepared.payloadHash!==row.payload_hash)throw autoPostError('TIKTOK_PAYLOAD_CHANGED',409)
   return {id:row.id,groupId:row.group_id,displayName:row.display_name,post:row.payload,payloadHash:row.payload_hash,status:row.status,expiresAt:row.expires_at,errorCode:row.error_code}
  },
  async submit(userId,{id,payloadHash,confirmed}={}){
   autoPostId(id)
   if(confirmed!==true)throw autoPostError('TIKTOK_CONSENT_REQUIRED')
   const row=await store.begin(userId,id,payloadHash)
   let outcome
   try{
    const prepared=preview(row)
    if(prepared.payloadHash!==payloadHash||row.payload_hash!==payloadHash)throw Object.assign(autoPostError('TIKTOK_PAYLOAD_CHANGED',409),{definite:true})
    let token
    try{token=vault.decrypt(row.token_ciphertext,binding(row))}catch(e){throw Object.assign(e,{definite:true})}
    let consumed=false
    const service=make(async args=>{
     if(consumed||args.consentId!==id||args.payloadHash!==payloadHash||args.groupId!==row.group_id||args.connectionId!==row.connection_id||args.authorId!==row.author_id)return {consumed:false}
     consumed=true;return {consumed:true,expiresAt:row.expires_at}
    })
    const result=await service.submit({authorId:row.author_id,connectionId:row.connection_id,groupId:row.group_id,post:row.payload,token,consentId:id,check:async()=>{if(Date.parse(row.expires_at)<=clock())throw Object.assign(autoPostError('TIKTOK_CONSENT_EXPIRED',409),{definite:true})}})
    outcome={status:'submitted',publishId:result.publishId}
   }catch(e){outcome={status:e?.definite===true?'failed':'needs_review',errorCode:errCode(e)}}
   return store.result(userId,id,outcome)
  },
  async poll(userId,id){
   const row=await store.poll(userId,id),token=vault.decrypt(row.token_ciphertext,binding(row))
   const result=await draft.status({token,publishId:row.publish_id})
   const postId=result.state==='published'?(result.postIds[0]||`tiktok-publish:${result.publishId}`):null
   return store.result(userId,id,{status:result.state,publishId:result.publishId,postId,errorCode:result.errorCode??null})
  },
  cancel(userId,id){return store.result(userId,id,{status:'cancelled',errorCode:'AUTHOR_AUTO_POST_TIKTOK_CONSENT_CANCELLED'})}
 }
}
