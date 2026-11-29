import {editPromotionDestination} from './destinationEditTransport.service.js'
const languages=new Set(['km','en','zh','ko','ja'])
export function createDestinationEditWorker({store,validator,token,edit=editPromotionDestination,clock=Date.now,onError=()=>{}}={}){
  if(![store?.claim,store?.confirm,store?.finish,validator?.validate,token,edit,clock,onError].every(f=>typeof f==='function'))throw new TypeError('DESTINATION_EDIT_DEPENDENCIES')
  let running=false
  const report=(code,c)=>{try{onError({code,language:c.language,delivery_id:c.id,job_id:c.job.id})}catch{}}
  return {async run(settings){
    if(!settings?.enabled||!languages.has(settings.language))return {state:'disabled'}
    const secret=String(token(settings.language)||'').trim()
    if(!/^\d+:[A-Za-z0-9_-]+$/.test(secret))return {state:'disabled'}
    if(running)return {state:'busy'}
    running=true
    try{
      const c=await store.claim(settings.language)
      if(!c)return {state:'idle'}
      const finish=async(outcome,options)=>{await store.finish(c,outcome,options);return {state:outcome,deliveryId:c.id}}
      let decision
      try{decision=await validator.validate(c.job,clock(),settings)}catch{report('DESTINATION_EDIT_VALIDATION_FAILED',c);return finish('retry',{error:'DESTINATION_EDIT_VALIDATION_FAILED',retrySeconds:300})}
      if(decision?.eligible!==true)return finish('failed',{error:'DESTINATION_EDIT_CONTENT_INELIGIBLE'})
      if(!await store.confirm(c))return finish('retry',{error:'DESTINATION_EDIT_CONTEXT_CHANGED',retrySeconds:60})
      try{await edit({token:secret,chatId:c.chatId,messageId:c.messageId,message:c.job.payload})}catch(e){
        report('DESTINATION_EDIT_FAILED',c)
        if(e?.uncertain||!e?.status||e.status>=500||e.status===429){const seconds=Math.max(60,Math.ceil(Number(e.retryAfter)||300));if(seconds<=3600)return finish('retry',{error:'DESTINATION_EDIT_RETRY',retrySeconds:seconds})}
        return finish('failed',{error:'DESTINATION_EDIT_PROVIDER_REJECTED'})
      }
      return finish('edited')
    }finally{running=false}
  }}
}
