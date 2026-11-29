const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const languages=new Set(['km','en','zh','ko','ja'])
const positive=v=>Number.isSafeInteger(v)&&v>0
const fail=code=>{throw Object.assign(new Error(code),{code})}
function key(c){if(typeof c?.id!=='string'||!uuid.test(c.id)||typeof c.claimId!=='string'||!uuid.test(c.claimId))fail('DESTINATION_EDIT_CLAIM_INVALID');return {p_id:c.id,p_claim:c.claimId}}
export function createDestinationEditStore(db){
  if(typeof db?.rpc!=='function')throw new TypeError('DESTINATION_EDIT_DB_REQUIRED')
  async function rpc(name,args){let r;try{r=await db.rpc(name,args)}catch{fail('DESTINATION_EDIT_DATABASE_FAILED')}if(r?.error)fail('DESTINATION_EDIT_DATABASE_FAILED');return r?.data}
  return {
    async claim(language){
      if(!languages.has(language))fail('DESTINATION_EDIT_LANGUAGE_INVALID')
      const c=await rpc('telegram_promotion_destination_edit_claim_v1',{p_language:language})
      if(c===null)return null
      key(c)
      if(c.language!==language||typeof c.chatId!=='string'||!/^-[1-9]\d{0,15}$/.test(c.chatId)||!Number.isSafeInteger(Number(c.chatId))||!positive(c.messageId)||!positive(c.revision)||!positive(c.attempt)||c.attempt>5||!uuid.test(c.job?.id||'')||c.job.language!==language||c.job.kind!=='update'||c.job.payload?.v2_revision!==c.revision||typeof c.job.payload.caption!=='string')fail('DESTINATION_EDIT_RESPONSE_INVALID')
      return c
    },
    async confirm(c){const value=await rpc('telegram_promotion_destination_edit_confirm_v1',{...key(c),p_payload:c.job.payload});if(typeof value!=='boolean')fail('DESTINATION_EDIT_RESPONSE_INVALID');return value},
    async finish(c,outcome,{error=null,retrySeconds=null}={}){
      if(!['edited','retry','failed'].includes(outcome)||(outcome==='edited'?error!==null:typeof error!=='string'||!(/^[A-Z0-9_]{1,100}$/).test(error))||(outcome==='retry'?(!Number.isInteger(retrySeconds)||retrySeconds<60||retrySeconds>3600):retrySeconds!==null))fail('DESTINATION_EDIT_OUTCOME_INVALID')
      if(await rpc('telegram_promotion_destination_edit_finish_v1',{...key(c),p_outcome:outcome,p_error:error,p_retry_seconds:retrySeconds})!==true)fail('DESTINATION_EDIT_CLAIM_LOST')
      return true
    }
  }
}
