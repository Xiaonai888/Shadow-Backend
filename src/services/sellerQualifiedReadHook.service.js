import {sellerUuid} from './sellerPolicy.service.js'
import {createSellerReaderTrackingRpc} from './sellerReaderTrackingRpc.service.js'
const skipped=()=>({tracked:false})
// Invoke only INSIDE the existing successful qualified-view controller, after
// record_episode_view_v2 returns counted=true. NOT a public route. The caller
// supplies the signed JWT already verified by the controller (never req.body),
// the canonical story/episode params verified by its access check and a server
// timestamp captured before counting the view. trackingRequested is only an
// optional workload gate, not evidence or an authorization decision.
// Reuse validateReaderDeviceSession and accountLifecycle.canAccess. Failures
// must not affect the preexisting view response, and no retries or workers.
export function createSellerQualifiedReadHook({ready=false,db,validateReaderDeviceSession,canAccess,onError=()=>{}}={}){
 if(ready!==true)return async()=>skipped()
 if(typeof validateReaderDeviceSession!=='function'||typeof canAccess!=='function'||typeof onError!=='function')throw new TypeError('Existing reader session and lifecycle verification required')
 const rpc=createSellerReaderTrackingRpc(db)
 return async function afterQualifiedRead({trackingRequested=false,decoded,storyId,episodeId,mode,viewResult,viewStartedAt}={}){
  if(trackingRequested!==true||mode!=='qualified'||viewResult?.counted!==true||decoded?.type!=='reader'||!decoded.session_id||!decoded.device_id||!decoded.jwt_id)return skipped()
  try{
   const buyer=sellerUuid(decoded.user_id),story=sellerUuid(storyId),episode=sellerUuid(episodeId)
   if(typeof viewStartedAt!=='string'||!Number.isFinite(Date.parse(viewStartedAt))||new Date(viewStartedAt).toISOString()!==viewStartedAt)return skipped()
   const session=await validateReaderDeviceSession(decoded)
   if(session?.ok!==true||await canAccess(buyer)!==true)return skipped()
   return await rpc.interest(buyer,{storyId:story,episodeId:episode,viewStartedAt})
  }catch{
   // Only a fixed diagnostic code; never expose user IDs, JWT or database text.
   try{onError('SELLER_QUALIFIED_READ_FAILED')}catch{}
   return skipped()
  }
 }
}
