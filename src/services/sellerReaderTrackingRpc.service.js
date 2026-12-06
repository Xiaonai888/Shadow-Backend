import {SellerError,sellerUuid,sellerSlug} from './sellerPolicy.service.js'
const invalid=()=>new SellerError('SELLER_INVALID_DATABASE_RESPONSE',503)
// Service-role bridge. Caller verifies session and server read evidence.
// resume never creates attribution; interest is NOT an HTTP handler.
export function createSellerReaderTrackingRpc(db){
 if(typeof db?.rpc!=='function')throw new TypeError('Existing Supabase client required')
 async function call(action,buyer,story,slug=null,episode=null,startedAt=null){
  const {data,error}=await db.rpc('shadow_seller_reader_tracking_server_v1',{
   p_action:action,p_buyer:sellerUuid(buyer),p_story:sellerUuid(story),p_slug:slug,p_episode:episode,p_view_started_at:startedAt,
  })
  if(error){const known={SELLER_DISABLED:503,SELLER_AUTHOR_POLICY_NOT_READY:503,SELLER_INVALID_INPUT:400,SELLER_FORBIDDEN:403};const code=error.message;throw new SellerError(Object.hasOwn(known,code)?code:'SELLER_OPERATION_FAILED',Object.hasOwn(known,code)?known[code]:503)}
  if(!data||typeof data!=='object'||Array.isArray(data)||typeof data.tracked!=='boolean')throw invalid()
  if(!data.tracked)return {tracked:false}
  if(!['clicked','interested','active'].includes(data.state))throw invalid()
  return {tracked:true,state:data.state}
 }
 return Object.freeze({
  resume(buyer,{slug,storyId}={}){return call('resume',buyer,storyId,sellerSlug(slug))},
  interest(buyer,{storyId,episodeId,viewStartedAt}={}){
   if(typeof viewStartedAt!=='string'||!Number.isFinite(Date.parse(viewStartedAt))||new Date(viewStartedAt).toISOString()!==viewStartedAt)throw new SellerError('SELLER_INVALID_INPUT')
   return call('interest',buyer,storyId,null,sellerUuid(episodeId),viewStartedAt)
  },
 })
}
