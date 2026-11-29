const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const languages=new Set(['km','en','zh','ko','ja'])
const validId=v=>typeof v==='string'&&uuid.test(v)
const validChat=v=>typeof v==='string'&&/^-[1-9]\d{0,15}$/.test(v)&&Number.isSafeInteger(Number(v))
const validAttempt=v=>Number.isInteger(v)&&v>=1&&v<=5
const fail=code=>{throw Object.assign(new Error(code),{code})}
export function createDestinationDeliveryStore(db){
  if(typeof db?.rpc!=='function')throw new TypeError('TELEGRAM_DELIVERY_DB_REQUIRED')
  async function rpc(name,args){let r;try{r=await db.rpc(name,args)}catch{fail('TELEGRAM_DELIVERY_DATABASE_FAILED')}if(r?.error)fail('TELEGRAM_DELIVERY_DATABASE_FAILED');return r?.data}
  const key=c=>{if(!validId(c?.id)||!validId(c?.claimId))fail('TELEGRAM_DELIVERY_CLAIM_INVALID');return {p_id:c.id,p_claim:c.claimId}}
  return {
    async stage(job){
      if(!validId(job?.id)||!validAttempt(job.attempts))fail('TELEGRAM_DELIVERY_JOB_INVALID')
      const data=await rpc('telegram_promotion_delivery_stage_v1',{p_queue:job.id,p_attempt:job.attempts})
      if(data===null)fail('TELEGRAM_DELIVERY_PARENT_CLAIM_LOST')
      if(!Number.isInteger(data?.created)||data.created<0||data.created>20)fail('TELEGRAM_DELIVERY_RESPONSE_INVALID')
      return data.created
    },
    async claim(language){
      if(!languages.has(language))fail('TELEGRAM_DELIVERY_LANGUAGE_INVALID')
      const c=await rpc('telegram_promotion_delivery_claim_v1',{p_language:language})
      if(c===null)return null
      key(c)
      if(c.language!==language||!validChat(c.chatId)||!validAttempt(c.attempt)||!validId(c.job?.id)||c.job.language!==language||!c.job.payload||typeof c.job.payload!=='object'||Array.isArray(c.job.payload))fail('TELEGRAM_DELIVERY_RESPONSE_INVALID')
      return c
    },
    async confirm(claim){const ok=await rpc('telegram_promotion_delivery_confirm_v1',{...key(claim),p_payload:claim.job.payload});if(typeof ok!=='boolean')fail('TELEGRAM_DELIVERY_RESPONSE_INVALID');return ok},
    async finish(claim,outcome,{error=null,sent=null,retrySeconds=null}={}){
      if(!['sent','retry','failed','uncertain','cancelled'].includes(outcome))fail('TELEGRAM_DELIVERY_OUTCOME_INVALID')
      let ids=null,group=null,revision=null
      if(outcome==='sent'){
        ids=sent?.messageIds;group=sent?.mediaGroupId??null;revision=Number.isInteger(claim.job.payload.v2_revision)?claim.job.payload.v2_revision:null
        const expected=Array.isArray(claim.job.payload.media)?claim.job.payload.media.length:1
        if(error!==null||sent?.chatId!==claim.chatId||!Array.isArray(ids)||ids.length!==expected||ids.length<1||ids.length>5||ids.some(i=>!Number.isSafeInteger(i)||i<1)||new Set(ids).size!==ids.length||sent.messageId!==ids[0]||(ids.length>1?(typeof group!=='string'||!group||group.length>200):group!==null)||(revision!==null&&revision<1))fail('TELEGRAM_DELIVERY_RESULT_INVALID')
      }else if(sent!==null||typeof error!=='string'||!(/^[A-Z0-9_]{1,100}$/).test(error))fail('TELEGRAM_DELIVERY_OUTCOME_INVALID')
      if(outcome==='retry'&&(!Number.isInteger(retrySeconds)||retrySeconds<60||retrySeconds>3600))fail('TELEGRAM_DELIVERY_RETRY_INVALID')
      const ok=await rpc('telegram_promotion_delivery_finish_v1',{...key(claim),p_outcome:outcome,p_error:error,p_ids:ids,p_group:group,p_revision:revision,p_retry_seconds:retrySeconds})
      if(ok!==true)fail('TELEGRAM_DELIVERY_CLAIM_LOST')
      return true
    }
  }
}
