import {tikTokDraftDigest} from './tiktokPostingMedia.service.js'
import {isTikTokJobId,tikTokQueueError} from './tiktokPostingQueueModel.service.js'
const fail=code=>{throw tikTokQueueError(code)}
export function createTikTokPostingPreview({source,store,queue,clientKey,enabled=()=>false,clock=Date.now}={}){
  if(![source?.load,store?.account,queue?.enqueue,clientKey,enabled,clock].every(f=>typeof f==='function'))throw TypeError('SOCIAL_TIKTOK_PREVIEW_DEPENDENCIES')
  async function preview({accountId,sourceId,source:kind,language}={}){
    const account=await store.account(accountId,clientKey())
    if(!account||account.refresh_state!=='ready'||!(Date.parse(account.token_expires_at)>clock())||!(Date.parse(account.refresh_expires_at)>clock())||(kind==='promotion'&&account.promotion_language!==language))fail('SOCIAL_TIKTOK_ACCOUNT_UNAVAILABLE')
    const fresh=await source.load({source:kind,sourceId,language})
    if(!fresh)fail('SOCIAL_TIKTOK_CONTENT_UNAVAILABLE')
    return {accountId,accountName:account.display_name,sourceId,sourceRevision:fresh.sourceRevision,content:fresh.content,scheduledAt:fresh.scheduledAt,approvedDigest:tikTokDraftDigest(accountId,fresh.content),autoPostAvailable:false}
  }
  return Object.freeze({preview,async approve(input,{actorId}={}){
    if(!enabled())fail('SOCIAL_TIKTOK_DRAFT_DISABLED')
    if(input?.confirmed!==true||!isTikTokJobId(input.requestId)||typeof actorId!=='string'||!actorId.trim()||actorId.length>128)fail('SOCIAL_TIKTOK_EXPLICIT_APPROVAL_REQUIRED')
    const current=await preview(input)
    if(input.approvedDigest!==current.approvedDigest||input.sourceRevision!==current.sourceRevision)fail('SOCIAL_TIKTOK_CONTENT_CHANGED')
    if(!enabled())fail('SOCIAL_TIKTOK_DRAFT_DISABLED')
    return queue.enqueue({accountId:current.accountId,sourceId:current.sourceId,sourceRevision:current.sourceRevision,requestId:input.requestId,actorId,content:current.content,approvedDigest:current.approvedDigest})
  }})
}
