import {createSocialPromotionWorker} from './socialPromotionWorker.service.js'
import {createWorkerStageObserver} from './promotionDiagnosticsWorkerStages.service.js'
export function createSharedPromotionPublisher({store,workerOptions,enabled=()=>false,onError=()=>{},diagnostics=null}={}){
  if(![store?.linkNext,store?.claim,store?.context,store?.finish,enabled,onError].every(f=>typeof f==='function')||!workerOptions)throw new TypeError('SOCIAL_SHARED_PUBLISHER_DEPENDENCIES')
  const guardedStore={claim:()=>enabled()?store.claim():null,context:job=>enabled()?store.context(job):null,finish:(...args)=>store.finish(...args)}
  const worker=createSocialPromotionWorker({...workerOptions,store:guardedStore,observeStage:createWorkerStageObserver(diagnostics)})
  let running=false
  const report=code=>{try{onError({code})}catch{}}
  return {async run(){
    if(!enabled())return {state:'disabled'}
    if(running)return {state:'busy'}
    running=true
    let linked=0,skipped=0,linkError=false
    try{
      for(let i=0;i<5&&enabled();i++){
        let r
        try{r=await store.linkNext()}catch{linkError=true;report('SOCIAL_SHARED_LINK_FAILED');break}
        if(r?.state==='idle')break
        if(r?.state==='linked')linked++
        else if(r?.state==='skipped')skipped++
        else{linkError=true;report('SOCIAL_SHARED_LINK_RESPONSE_INVALID');break}
      }
      if(!enabled())return {state:'disabled',linked,skipped}
      // A link error must not suppress draining an already durable queued job.
      const result=await worker.run()
      return {state:'ok',linked,skipped,worker:result,...(linkError?{link_error:true}:{})}
    }catch{report('SOCIAL_SHARED_PUBLISHER_FAILED');return {state:'failed',linked,skipped}}
    finally{running=false}
  }}
}
