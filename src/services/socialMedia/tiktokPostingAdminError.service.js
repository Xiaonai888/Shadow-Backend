const codes=Object.freeze({
  SOCIAL_ADMIN_PERMISSION_REQUIRED:[403,'Owner permission required'],
  SOCIAL_TIKTOK_SESSION_INVALID:[401,'Admin session invalid'],
  SOCIAL_TIKTOK_ADMIN_INPUT_INVALID:[400,'Invalid posting input'],
  SOCIAL_TIKTOK_EXPLICIT_APPROVAL_REQUIRED:[400,'Confirm the exact preview before uploading'],
  SOCIAL_TIKTOK_HISTORY_FILTER_INVALID:[400,'Invalid history filters'],
  SOCIAL_TIKTOK_DRAFT_DISABLED:[503,'TikTok draft upload is disabled'],
  SOCIAL_TIKTOK_OAUTH_DISABLED:[503,'TikTok connection is disabled'],
  SOCIAL_TIKTOK_ACCOUNT_UNAVAILABLE:[409,'Reconnect the account or check its language and token status'],
  SOCIAL_TIKTOK_DRAFT_SCOPE_REQUIRED:[409,'Reconnect TikTok with video.upload permission'],
  SOCIAL_TIKTOK_CONTENT_UNAVAILABLE:[409,'Content is no longer eligible or available'],
  SOCIAL_TIKTOK_CONTENT_CHANGED:[409,'Content changed; open a new preview'],
  SOCIAL_TIKTOK_APPROVAL_EXPIRED:[409,'Approval expired; open a new preview'],
  SOCIAL_TIKTOK_DUPLICATE_PENDING:[409,'An upload of this content is already pending'],
  SOCIAL_TIKTOK_REQUEST_CONFLICT:[409,'Request ID is already in use'],
  SOCIAL_TIKTOK_MEDIA_CONFIG_REQUIRED:[503,'Cloudflare media URL configuration is required'],
  SOCIAL_TIKTOK_CONFIG_INVALID:[503,'TikTok configuration is incomplete'],
  SOCIAL_TIKTOK_MEDIA_URL_INVALID:[422,'Media URL is invalid'],
  SOCIAL_TIKTOK_MEDIA_OUTSIDE_VERIFIED_PREFIX:[422,'Media must use the verified Cloudflare URL'],
  SOCIAL_TIKTOK_MEDIA_FORMAT_INVALID:[422,'Media format is unsupported'],
  SOCIAL_TIKTOK_EVENT_IMAGE_REQUIRED:[422,'Event image is required'],
  SOCIAL_TIKTOK_CAPTION_INVALID:[422,'Caption exceeds the supported limit'],
  SOCIAL_TIKTOK_QUEUE_DATABASE_FAILED:[503,'Publishing queue is unavailable'],
  SOCIAL_TIKTOK_HISTORY_DATABASE_FAILED:[503,'Publishing history is unavailable'],
  SOCIAL_TIKTOK_SOURCE_DATABASE_FAILED:[503,'Content source is unavailable'],
  SOCIAL_TIKTOK_CREDENTIAL_DATABASE_FAILED:[503,'Account credentials are unavailable'],
  SOCIAL_TIKTOK_CREDENTIAL_INVALID:[503,'Account credentials could not be read']
})
export function tikTokPostingAdminError(error){
  const candidate=error?.code
  const code=typeof candidate==='string'&&Object.hasOwn(codes,candidate)?candidate:'SOCIAL_TIKTOK_ADMIN_REQUEST_FAILED'
  const [status,message]=codes[code]??[500,'TikTok posting request failed']
  return {status,code,message}
}
export function wrapTikTokPostingAdmin(fn,{onError=()=>{}}={}){
  return async(req,res)=>{
    try{return res.json({ok:true,...await fn(req)})}catch(error){
      const safe=tikTokPostingAdminError(error)
      if(safe.status>=500)try{onError(safe.code)}catch{}
      return res.status(safe.status).json({ok:false,code:safe.code,message:safe.message})
    }
  }
}
