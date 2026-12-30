import { createPromotionSourceV2 } from './sourceV2.service.js'
import { createPromotionQueueV2 } from './queueV2.service.js'
import { createPromotionUpdateQueueV2,createPromotionEditWorkerV2 } from './updateQueueV2.service.js'
import { createPromotionStatusSourceV2 } from './statusSourceV2.service.js'
import { createPromotionMessageBuilderV2,buildStoryPromotionV2 } from './messageV2.service.js'
import { createPromotionOptionalV2 } from './optionalV2.service.js'
import { createPromotionUpdatePreparerV2 } from './prepareUpdatesV2.service.js'
import { createPromotionValidatorV2 } from './validateV2.service.js'
import { createPromotionWorkerV2 } from './workerV2.service.js'
import { createPromotionCompletionV2 } from './completionV2.service.js'
import { promotionSlotsV2,nextPromotionSlotV2 } from './scheduleV2.service.js'
import { createPromotionBoundedSourceV2 } from './boundedSourceV2.service.js'
import { createPromotionPriorityQueueV2 } from './priorityQueueV2.service.js'
import { createPromotionSlotExecutorV2 } from './slotExecutorV2.service.js'
import { createPromotionReliabilityV2 } from './reliabilityV2.service.js'
import { createDestinationDeliveryStore } from './destinationDeliveryStore.service.js'
import { createDestinationDeliveryWorker } from './destinationDeliveryWorker.service.js'
import { createDestinationEditStore } from './destinationEditStore.service.js'
import { createDestinationEditWorker } from './destinationEditWorker.service.js'
import { createSharedPromotionSelectionStore } from '../socialMedia/sharedPromotionSelectionStore.service.js'
import { promotionDiagnostics } from '../socialMedia/promotionDiagnosticsInstance.service.js'
import { createUpdateTodaySelectionRuntime } from '../socialMedia/updateTodaySelectionRuntime.service.js'
import { createUpdateTodaySnapshotStore } from '../socialMedia/updateTodaySnapshotStore.service.js'
import { createSocialPromotionPostLoader } from '../socialMedia/socialPromotionPostLoader.service.js'
import { createSocialPromotionContentSource } from '../socialMedia/socialPromotionContentSource.service.js'
import { createSmartContentSource } from '../smartContent/contentSource.service.js'
import { sharedSocialPostContent } from '../smartContent/socialPostContentBridge.service.js'

export function createPromotionIntegrationV2({db,queue,source,candidates,token,onError=()=>{},safeCoverUrl=null,reliabilityEnabled=false,recovery=null,slotAlert=null}){
  if(safeCoverUrl){
    const u=new URL(safeCoverUrl)
    if(u.protocol!=='https:'||u.username||u.password)throw new TypeError('Invalid safe cover URL')
    safeCoverUrl=u.href
  }
  const dataSource=reliabilityEnabled?createPromotionBoundedSourceV2(db,{onError}):createPromotionSourceV2(db)
  const priority=reliabilityEnabled?createPromotionPriorityQueueV2({db,queue,recovery}):null
  const optionalQueue=createPromotionQueueV2(db)
  const updateQueue=createPromotionUpdateQueueV2(db)
  const statusSource=createPromotionStatusSourceV2(db)
  const baseBuilder=createPromotionMessageBuilderV2({source:dataSource,statusSource,safeCoverUrl})
  const messageBuilder={async build(options){
    if(!options.story?.is_adult&&!options.episode?.is_adult)return baseBuilder.build({...options,approvedPublicPreview:false,approvedPublicCover:false})
    if(options.postType==='solo'||!safeCoverUrl)return null
    const statusContext=await statusSource.status(options.story.id,options.episode.id)
    return buildStoryPromotionV2({...options,story:{...options.story,title:options.language==='km'?'រឿងសម្រាប់មនុស្សពេញវ័យ':'Mature story'},episode:{...options.episode,title:'',content:''},authorName:'',content:'',statusContext,mangaPreview:null,approvedPublicPreview:false,approvedPublicCover:false,safeCoverUrl})
  }}
  const completion=createPromotionCompletionV2({db,source,onError})
  const optional=createPromotionOptionalV2({db,source:dataSource,storySource:source,queue:optionalQueue,messageBuilder})
  const prepare=createPromotionUpdatePreparerV2({source,updateQueue,messageBuilder,onError})
  const baseValidator=createPromotionValidatorV2({db,legacy:candidates,source,messageBuilder,safeCoverUrl})
  const validator={async validate(job,...args){
    if(job.job_key?.startsWith('completion:')){
      const {data,error}=await db.rpc('telegram_promotion_v2_completion_valid',{p_id:job.id})
      if(error)throw new Error('Completion validation failed')
      if(data!==true)return {eligible:false,reason:'completion_event_changed'}
    }
    return baseValidator.validate(job,...args)
  }}
  const destinationStore=createDestinationDeliveryStore(db)
  const deliveryWorker=createDestinationDeliveryWorker({store:destinationStore,validator,token,onError})
  const destinationEditWorker=createDestinationEditWorker({store:createDestinationEditStore(db),validator,token,onError})
  const destinationDue=new Map()
  const destinationEnabled=language=>process.env.TELEGRAM_PROMOTION_DESTINATIONS_ADMIN_ENABLED==='true'&&['km','en'].includes(language)
  const stageDestinations=async job=>{
    if(!destinationEnabled(job.language))return
    const created=await destinationStore.stage(job)
    if(created>0)destinationDue.delete(job.language)
  }
  const destinations={async run(settings,now=Date.now()){
    const language=settings?.language
    if(!settings?.enabled||!destinationEnabled(language))return {next:Infinity,problem:null}
    const due=destinationDue.get(language)||0
    if(due>now)return {next:due,problem:null}
    let active=false,problem=null
    for(const [task,runner] of [['DELIVERY',deliveryWorker],['EDIT',destinationEditWorker]]){
      try{
        const result=await runner.run(settings)
        if(!['idle','disabled'].includes(result?.state))active=true
      }catch{
        const code=`TELEGRAM_DESTINATION_${task}_CYCLE_FAILED`
        problem=problem||new Error(code)
        try{onError({code,language})}catch{}
      }
    }
    const next=now+(problem?60000:active?15000:300000)
    destinationDue.set(language,next)
    return {next,problem}
  }}
  const selectionStore=createSharedPromotionSelectionStore(db)
  let snapshotSelectionStore=null
  const sharedStore={...selectionStore,async stage(job){
    if(process.env.SHARED_PROMOTION_SNAPSHOT_ENABLED!=='true')return selectionStore.stage(job)
    if(!snapshotSelectionStore){
      const loadContent=createSocialPromotionPostLoader({freshSource:createSocialPromotionContentSource(db),sharedSource:createSmartContentSource(db),postContent:sharedSocialPostContent,statusSource,adaptPost:({content})=>content})
      snapshotSelectionStore=createUpdateTodaySelectionRuntime({selectionStore,snapshotStore:createUpdateTodaySnapshotStore(db),loadContent,enabled:()=>process.env.SHARED_PROMOTION_SNAPSHOT_ENABLED==='true',onError})
    }
    return snapshotSelectionStore.stage(job)
  }}
  const sharedSelectionBridge=promotionDiagnostics.selectionBridge({store:sharedStore,enabled:()=>process.env.SHARED_PROMOTION_UPDATE_TODAY_ENABLED==='true',onError})
  const worker=createPromotionWorkerV2({queue:priority?.queue||queue,optionalQueue,updateQueue,validator,token,onError,stageDestinations,sharedSelectionBridge})
  const editWorker=createPromotionEditWorkerV2({queue:updateQueue,token,onError})
  const reliability=reliabilityEnabled?createPromotionReliabilityV2({db,onError,execute:createPromotionSlotExecutorV2({db,source:dataSource,storySource:source,queue:optionalQueue,messageBuilder,onError})}):null
  return {reliability,recovery:priority?.recovery,slotAlert,supports:language=>['km','en'].includes(language),prepare,optional,completion,worker,editWorker,updateQueue,destinations,slots:promotionSlotsV2,nextSlot:nextPromotionSlotV2}
}
