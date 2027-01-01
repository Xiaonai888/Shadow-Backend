import { createSmartContentSource } from '../smartContent/contentSource.service.js'
import { sharedSelection, chooseSharedCaption } from '../smartContent/telegramContentBridge.service.js'
import { sharedSocialPostContent } from '../smartContent/socialPostContentBridge.service.js'
import { createPromotionStatusSourceV2 } from '../telegramPromotion/statusSourceV2.service.js'
import { adaptSocialPromotionPost } from './platformPostAdapter.service.js'
import { adaptThreadsPromotionPost } from './threadsPostAdapter.service.js'
import { createThreadsPromotionPublisher } from './threadsPromotionPublisher.service.js'
import { createSocialPromotionQueue } from './socialPromotionQueue.service.js'
import { createSocialPromotionWorkerStore } from './socialPromotionWorkerStore.service.js'
import { createSocialPromotionExceptions } from './socialPromotionExceptions.service.js'
import { createSocialPromotionPlanner } from './socialPromotionPlanner.service.js'
import { createSocialPromotionWorker } from './socialPromotionWorker.service.js'
import { createSocialPromotionContentSource } from './socialPromotionContentSource.service.js'
import { createSocialPromotionPostLoader } from './socialPromotionPostLoader.service.js'
import { publishFacebookPromotion } from './facebookPromotionPublisher.service.js'
import { prepareInstagramPromotion, createInstagramCarousel, publishInstagramContainer } from './instagramPromotionPublisher.service.js'
import { createSharedPromotionDispatchStore } from './sharedPromotionDispatchStore.service.js'
import { createSharedPromotionDispatcher } from './sharedPromotionDispatcher.service.js'
import { createSharedPromotionPublisherStore } from './sharedPromotionPublisherStore.service.js'
import { createSharedPromotionPublisher } from './sharedPromotionPublisher.service.js'
import { promotionDiagnostics } from './promotionDiagnosticsInstance.service.js'
import { createUpdateTodayRuntimeLoader } from './updateTodayRuntime.service.js'
import {
  observeSharedPromotionStart, observeSharedPromotionOutcome, observeSharedPromotionFailure,
} from '../sharedPromotionRuntimeEvidence.service.js'

export function createSocialPromotionIntegration({db,decryptToken,prepareMedia,clock=Date.now,sharedEnabled=()=>false,onError=()=>{}}={}){
  if(!db?.rpc||typeof decryptToken!=='function'||typeof prepareMedia!=='function'||typeof clock!=='function')throw new TypeError('SOCIAL_INTEGRATION_DEPENDENCIES')
  const source=createSmartContentSource(db)
  const freshSource=createSocialPromotionContentSource(db)
  const queue=createSocialPromotionQueue(db)
  const store=createSocialPromotionWorkerStore(db)
  const statusSource=createPromotionStatusSourceV2(db)
  const loaderOptions={freshSource,sharedSource:source,postContent:sharedSocialPostContent,statusSource,clock}
  const adaptPost=input=>input.platform==='threads'?adaptThreadsPromotionPost(input):adaptSocialPromotionPost(input)
  const loadPost=createSocialPromotionPostLoader({...loaderOptions,adaptPost})
  const loadContent=createSocialPromotionPostLoader({...loaderOptions,adaptPost:({content})=>content})
  const snapshotLoader=createUpdateTodayRuntimeLoader({db,loadPost,loadContent,adaptPost})
  const planner=createSocialPromotionPlanner({source,selection:sharedSelection,chooseCaption:chooseSharedCaption,queue,updateSource:freshSource,exceptions:createSocialPromotionExceptions(db)})
  const workerOptions={loadPost,decryptToken,prepareMedia,publishFacebook:publishFacebookPromotion,prepareInstagram:prepareInstagramPromotion,createInstagramCarousel,publishInstagramContainer,threadsPublisher:createThreadsPromotionPublisher()}
  const worker=createSocialPromotionWorker({store,...workerOptions})
  const dispatcher=createSharedPromotionDispatcher({store:promotionDiagnostics.dispatchStore(createSharedPromotionDispatchStore(db)),enabled:sharedEnabled,onError})
  const publisher=createSharedPromotionPublisher({store:promotionDiagnostics.publisherStore(createSharedPromotionPublisherStore(db)),workerOptions:{...workerOptions,loadPost:input=>process.env.SHARED_PROMOTION_SNAPSHOT_ENABLED==='true'?snapshotLoader(input):loadPost(input)},enabled:sharedEnabled,onError,diagnostics:promotionDiagnostics.runtime})
  return {
    plan(options){return planner.plan({...options,now:clock()})},
    runWorker(){return worker.run()},
    async runShared(){
      if(!sharedEnabled())return {state:'disabled'}
      observeSharedPromotionStart()
      try {
        // Keep the original dispatch -> publish sequence, including durable recovery.
        const dispatch=await dispatcher.run()
        const publish=await publisher.run()
        observeSharedPromotionOutcome({dispatch,publish})
        return {dispatch,publish}
      } catch(error) {
        observeSharedPromotionFailure()
        throw error
      }
    },
    clearCache(){source.clearCache()}
  }
}
