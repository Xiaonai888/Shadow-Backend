import {createTikTokPostingCredentials} from './tiktokPostingCredentials.service.js'
import {createTikTokPostingQueueStore} from './tiktokPostingQueueStore.service.js'
import {createTikTokPostingQueueWorker} from './tiktokPostingQueueWorker.service.js'
import {createTikTokPostingHistory} from './tiktokPostingHistory.service.js'
import {createTikTokPostingPreview} from './tiktokPostingPreview.service.js'
import {createTikTokSharedSourceStore} from './tiktokSharedSourceStore.service.js'
import {createTikTokSharedContent,createTikTokSharedPromotionLoader} from './tiktokSharedContent.service.js'
import {createTikTokDraftPublisher} from './tiktokDraftPublisher.service.js'
import {tikTokPostingPublicUrl,tikTokPostingRuntimeEnabled} from './tiktokPostingRuntimeConfig.service.js'
import {tikTokQueueError} from './tiktokPostingQueueModel.service.js'
export async function createTikTokPostingIntegration({db,decrypt,env=process.env,clock=Date.now,fetchImpl=globalThis.fetch,onError=()=>{},loadPromotionPost}={}){
  if(![db?.from,db?.rpc,decrypt,clock,fetchImpl,onError].every(fn=>typeof fn==='function'))throw TypeError('SOCIAL_TIKTOK_INTEGRATION_DEPENDENCIES')
  const publicUrl=tikTokPostingPublicUrl(env)
  if(!publicUrl)throw tikTokQueueError('SOCIAL_TIKTOK_MEDIA_CONFIG_REQUIRED')
  const clientKey=()=>env.SOCIAL_TIKTOK_CLIENT_KEY
  const enabled=()=>tikTokPostingRuntimeEnabled(env)&&tikTokPostingPublicUrl(env)===publicUrl
  const loadCredentials=createTikTokPostingCredentials({db,clientKey,decrypt,env,clock})
  const queue=createTikTokPostingQueueStore({db,clientKey,publicUrl,clock})
  const store=createTikTokSharedSourceStore(db)
  const source=createTikTokSharedContent({store,loadPromotionPost:loadPromotionPost??await createTikTokSharedPromotionLoader({db,clock}),publicUrl,clock})
  const preview=createTikTokPostingPreview({source,store,queue,clientKey,enabled,clock})
  const history=createTikTokPostingHistory({db,clientKey})
  const publisher=createTikTokDraftPublisher({env,fetchImpl,clock})
  const worker=createTikTokPostingQueueWorker({store:queue,publisher,loadCredentials,loadFreshContent:source.loadFreshContent,publicUrl,enabled,clock,onError})
  async function check(input){
    if(!enabled())throw tikTokQueueError('SOCIAL_TIKTOK_DRAFT_DISABLED')
    if(!await loadCredentials({account_id:input?.accountId,source:input?.source,language:input?.language,phase:'upload'}))throw tikTokQueueError('SOCIAL_TIKTOK_ACCOUNT_UNAVAILABLE')
  }
  return Object.freeze({
    async preview(input){await check(input);return preview.preview(input)},
    async approve(input,context){await check(input);return preview.approve(input,context)},
    history:filters=>history.list(filters),
    runWorker:()=>worker.run(),
    capabilities:()=>({draftRuntimeEnabled:enabled(),autoPostAvailable:false})
  })
}
