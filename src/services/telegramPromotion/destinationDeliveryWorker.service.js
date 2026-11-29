import {sendPromotionDestination} from './destinationDeliveryTransport.service.js'
const languages=new Set(['km','en','zh','ko','ja'])
export function createDestinationDeliveryWorker({store,validator,token,send=sendPromotionDestination,clock=Date.now,onError=()=>{}}={}){
  if(![store?.claim,store?.confirm,store?.finish,validator?.validate,token,send,clock,onError].every(f=>typeof f==='function'))throw new TypeError('TELEGRAM_DELIVERY_DEPENDENCIES')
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
      try{decision=await validator.validate(c.job,clock(),settings)}catch{report('DELIVERY_VALIDATION_FAILED',c);return finish('retry',{error:'DELIVERY_VALIDATION_FAILED',retrySeconds:300})}
      if(decision?.eligible!==true)return finish('cancelled',{error:'DELIVERY_CONTENT_INELIGIBLE'})
      if(!await store.confirm(c))return finish('cancelled',{error:'DELIVERY_CONTEXT_CHANGED'})
      let sent
      try{sent=await send({token:secret,chatId:c.chatId,message:c.job.payload})}catch(e){
        report('DELIVERY_SEND_FAILED',c)
        if(e?.uncertain||!e?.status||e.status>=500)return finish('uncertain',{error:'DELIVERY_RESULT_UNKNOWN'})
        if(e.status===429){const seconds=Math.max(60,Math.ceil(Number(e.retryAfter)||300));if(seconds>3600)return finish('failed',{error:'DELIVERY_RATE_LIMIT_WINDOW'});return finish('retry',{error:'DELIVERY_RATE_LIMIT',retrySeconds:seconds})}
        return finish('failed',{error:'DELIVERY_PROVIDER_REJECTED'})
      }
      return finish('sent',{sent})
    }finally{running=false}
  }}
}
