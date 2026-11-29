import {tikTokPostingCapabilities} from './tiktokPostingScopes.service.js'
import {buildTikTokDraftMedia,tikTokDraftDigest} from './tiktokPostingMedia.service.js'
import {createTikTokPostingTransport,TikTokPostingError} from './tiktokPostingTransport.service.js'
const validId=v=>typeof v==='string'&&/^[A-Za-z0-9_.~-]{1,64}$/.test(v)
const fail=(code,options)=>{throw new TikTokPostingError(code,options)}
const statuses=Object.freeze({PROCESSING_UPLOAD:'processing',PROCESSING_DOWNLOAD:'processing',SEND_TO_USER_INBOX:'awaiting_user',PUBLISH_COMPLETE:'published',FAILED:'failed'})
export function createTikTokDraftPublisher({env=process.env,fetchImpl=globalThis.fetch,clock=Date.now}={}) {
  const request=createTikTokPostingTransport({fetchImpl})
  function check(credentials){
    if(!tikTokPostingCapabilities(credentials?.scope,env).draftUploadAvailable)fail('SOCIAL_TIKTOK_DRAFT_SCOPE_REQUIRED')
    if(!Number.isFinite(Date.parse(credentials.expiresAt))||Date.parse(credentials.expiresAt)<=clock())fail('SOCIAL_TIKTOK_ACCESS_EXPIRED')
  }
  return Object.freeze({
    async upload({accountId,credentials,content,approvedDigest}={}){
      check(credentials)
      const media=buildTikTokDraftMedia(content,{publicUrl:env.R2_PUBLIC_URL})
      if(typeof approvedDigest!=='string'||approvedDigest!==tikTokDraftDigest(accountId,media))fail('SOCIAL_TIKTOK_EXPLICIT_APPROVAL_REQUIRED')
      const photo=media.mediaType==='photo'
      const body=photo?{post_mode:'MEDIA_UPLOAD',media_type:'PHOTO',post_info:{title:media.title,description:media.description},source_info:{source:'PULL_FROM_URL',photo_images:media.photos,photo_cover_index:media.coverIndex}}:{source_info:{source:'PULL_FROM_URL',video_url:media.videoUrl}}
      const {data,logId}=await request(photo?'photo':'video',credentials.accessToken,body)
      if(!validId(data.publish_id))fail('SOCIAL_TIKTOK_PUBLISH_ID_UNKNOWN',{uncertain:true,logId})
      return {state:'processing',publishId:data.publish_id,logId}
    },
    async status({credentials,publishId}={}){
      check(credentials)
      if(!validId(publishId))fail('SOCIAL_TIKTOK_PUBLISH_ID_INVALID')
      const {data,logId}=await request('status',credentials.accessToken,{publish_id:publishId})
      if(!Object.hasOwn(statuses,data.status))fail('SOCIAL_TIKTOK_STATUS_UNKNOWN',{logId})
      return {state:statuses[data.status],providerStatus:data.status,publishId,logId,errorCode:data.status==='FAILED'&&typeof data.fail_reason==='string'&&/^[A-Za-z0-9_]{1,100}$/.test(data.fail_reason)?data.fail_reason:null}
    }
  })
}
