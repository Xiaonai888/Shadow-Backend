const LANGUAGES=new Set(['km','en'])
const safe=value=>String(value?.message??value??'UNKNOWN').replace(/\b\d+(?::|%3a)[A-Za-z0-9_-]+/gi,'[redacted]').replace(/Bearer\s+\S+/gi,'Bearer [redacted]').slice(0,500)
export class PromotionSlotReportInputError extends Error {}
export function classifySlotV2(row,now=Date.now()){
  if(row.queue_status==='sent'||row.status==='sent')return 'sent'
  if(row.queue_status==='uncertain'||row.status==='uncertain')return 'uncertain'
  if(row.status==='skipped')return 'skipped'
  if(row.status==='missed')return 'missed'
  if(row.status==='failed'||row.queue_status==='failed')return 'failed'
  if(row.queue_status==='cancelled')return Date.parse(row.expires_at)<=now?'missed':'failed'
  if(Date.parse(row.expires_at)<=now)return row.queue_status==='sending'?'uncertain':'missed'
  if(Date.parse(row.due_at)+900000<=now)return 'delayed'
  return row.status
}
export function createPromotionSlotMonitorV2(db,{clock=Date.now}={}){
  if(!db?.rpc)throw new TypeError('Missing slot monitor database')
  return {async history(query={}){
    const language=query.language??'km',raw=query.page??'1'
    if(!LANGUAGES.has(language)||!/^\d{1,2}$/.test(String(raw))||Number(raw)<1||Number(raw)>10)throw new PromotionSlotReportInputError('Invalid slot language or page')
    const page=Number(raw)
    const response=await db.rpc('telegram_promotion_v2_slot_report',{p_language:language,p_page:page})
    if(response?.error)throw new Error(safe(response.error))
    const rows=response?.data
    if(!Array.isArray(rows)||rows.length>11||rows.some(row=>row.language!==language||!Number.isFinite(Date.parse(row.due_at))||!Number.isFinite(Date.parse(row.expires_at))))throw new TypeError('Invalid slot report response')
    const now=clock()
    return {language,page,has_more:rows.length>10,measured_at:new Date(now).toISOString(),items:rows.slice(0,10).map(row=>({...row,last_reason:row.last_reason==null?null:safe(row.last_reason),queue_error:row.queue_error==null?null:safe(row.queue_error),alert_error:row.alert_error==null?null:safe(row.alert_error),effective_status:classifySlotV2(row,now)}))}
  }}
}
