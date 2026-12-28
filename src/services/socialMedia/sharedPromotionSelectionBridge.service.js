const supported=new Set(['update','solo','group'])
export function createSharedPromotionSelectionBridge({store,enabled=()=>false,onError=()=>{},diagnostics}={}){
  if(typeof store?.stage!=='function'||typeof enabled!=='function'||typeof onError!=='function')throw new TypeError('SHARED_PROMOTION_BRIDGE_DEPENDENCIES')
  return {async stageValidated({job,settings,decision}={}){
    const emit=(status,code,reason)=>{try{if(job?.kind==='update'&&diagnostics?.active())diagnostics.record({source:'update_today',stage:'selection_bridge',status,code,reason,jobId:job.id,traceId:job.id,language:job.language,file:'sharedPromotionSelectionBridge.service.js',function:'stageValidated'})}catch{}}
    emit('success','BRIDGE_ENTERED','CALLED')
    if(!enabled()){emit('disabled','BRIDGE_DISABLED','FLAG_FALSE');return {state:'disabled'}}
    if(decision?.eligible!==true||settings?.enabled!==true||job?.language!==settings.language){emit('skipped','BRIDGE_INELIGIBLE',decision?.eligible!==true?'DECISION_INELIGIBLE':settings?.enabled!==true?'SETTINGS_DISABLED':'LANGUAGE_MISMATCH');return {state:'ineligible'}}
    if(!supported.has(job.kind))return {state:'unsupported'}
    if(job.kind==='update'&&(!Number.isInteger(job.payload?.v2_revision)||job.payload.v2_revision<1)){emit('skipped','BRIDGE_UNSUPPORTED','REVISION_INVALID');return {state:'unsupported'}}
    try{
      const result=await store.stage(job)
      if(!['staged','existing','expired','unsupported'].includes(result?.state)){emit('failed','BRIDGE_STAGE_REJECTED',['invalid','claim_lost'].includes(result?.state)?result.state:'UNEXPECTED_STATE');throw new Error('SHARED_PROMOTION_STAGE_REJECTED')}
      emit(['staged','existing'].includes(result.state)?'success':'skipped','BRIDGE_STAGE_RESULT',result.state)
      return result
    }catch{
      emit('failed','BRIDGE_STAGE_FAILED','STORE_FAILED_OR_REJECTED')
      try{onError({code:'SHARED_PROMOTION_STAGE_FAILED',jobId:job.id,language:job.language})}catch{}
      return {state:'failed'}
    }
  }}
}
