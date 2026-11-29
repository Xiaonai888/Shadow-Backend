const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SLOT=/^\d{4}-\d{2}-\d{2}T(?:11|18|21):00$/
const safe=value=>String(value?.message??value??'UNKNOWN').replace(/\b\d+(?::|%3a)[A-Za-z0-9_-]+/gi,'[redacted]').replace(/Bearer\s+\S+/gi,'Bearer [redacted]').slice(0,300)
const escape=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const validLanguage=language=>['km','en'].includes(language)
function read(response){if(response?.error)throw new Error(safe(response.error));return response?.data}
export function formatSlotAlertV2(rows){
  return ['⚠️ <b>Shadow Promotion V2 — Slot Watchdog</b>',...rows.flatMap(row=>['',`<b>${escape(row.language.toUpperCase())} · ${escape(row.slot_key.replace('T',' '))} (Cambodia)</b>`,`Status: ${escape(row.status)} | Attempts: ${Number(row.attempts)||0}`,`Reason: ${escape(safe(row.reason))}`,row.next_attempt_at?'Recovery remains scheduled while eligible.':'Check System Control for the final result.']), '', 'Verify unknown Telegram deliveries before resending.'].join('\n')
}
export function createPromotionSlotAlertV2({db,send,chatId=()=>'',configured=()=>false,onError=()=>{}}){
  if(!db?.rpc||typeof send!=='function')throw new TypeError('Missing slot alert dependencies')
  const pending=new Map()
  const report=(language,error)=>{try{onError({code:'TELEGRAM_PROMOTION_SLOT_ALERT_FAILED',language,message:safe(error)})}catch{}}
  async function deliver(language,destination){
    let claim
    try{
      claim=read(await db.rpc('telegram_promotion_v2_claim_slot_alert',{p_language:language,p_chat_id:destination}))
      if(!claim||!Array.isArray(claim.rows)||claim.rows.length>6||claim.rows.some(r=>r.language!==language||!SLOT.test(r.slot_key)||typeof r.reason!=='string')||(!claim.rows.length?claim.claimId!==null:!UUID.test(claim.claimId||'')))throw new TypeError('Invalid slot alert claim')
      if(!claim.rows.length)return {state:'idle',count:0}
      let outcome='sent',messageId=null,error=null
      try{
        const response=await send(formatSlotAlertV2(claim.rows),{chat_id:destination})
        messageId=response?.result?.message_id
        if(response?.ok!==true||!Number.isSafeInteger(messageId)||messageId<=0)throw new Error('Alert delivery not confirmed')
      }catch(e){outcome='uncertain';messageId=null;error=safe(e);report(language,e)}
      const count=read(await db.rpc('telegram_promotion_v2_finish_slot_alert',{p_claim_id:claim.claimId,p_outcome:outcome,p_message_id:messageId,p_error:error}))
      if(count!==claim.rows.length)throw new Error('Slot alert confirmation missing or claim changed')
      return {state:outcome,count}
    }catch(e){report(language,e);return {state:'error',count:0}}
  }
  return {async pulse(language){
    const destination=String(chatId()||'').trim()
    if(!validLanguage(language)||!configured()||! /^-?\d{5,20}$/.test(destination))return {state:'disabled',count:0}
    if(pending.has(language))return pending.get(language)
    const work=deliver(language,destination).finally(()=>pending.delete(language))
    pending.set(language,work)
    return work
  }}
}
