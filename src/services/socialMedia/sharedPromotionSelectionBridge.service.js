const supported=new Set(['update','solo','group'])
export function createSharedPromotionSelectionBridge({store,enabled=()=>false,onError=()=>{}}={}){
  if(typeof store?.stage!=='function'||typeof enabled!=='function'||typeof onError!=='function')throw new TypeError('SHARED_PROMOTION_BRIDGE_DEPENDENCIES')
  return {async stageValidated({job,settings,decision}={}){
    if(!enabled())return {state:'disabled'}
    if(decision?.eligible!==true||settings?.enabled!==true||job?.language!==settings.language)return {state:'ineligible'}
    if(!supported.has(job.kind))return {state:'unsupported'}
    if(job.kind==='update'&&(!Number.isInteger(job.payload?.v2_revision)||job.payload.v2_revision<1))return {state:'unsupported'}
    try{
      const result=await store.stage(job)
      if(!['staged','existing','expired','unsupported'].includes(result?.state))throw new Error('SHARED_PROMOTION_STAGE_REJECTED')
      return result
    }catch{
      try{onError({code:'SHARED_PROMOTION_STAGE_FAILED',jobId:job.id,language:job.language})}catch{}
      return {state:'failed'}
    }
  }}
}
