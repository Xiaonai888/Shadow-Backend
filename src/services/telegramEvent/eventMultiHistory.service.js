import {EventAdminError,requireId,requireLanguage} from './validation.service.js'
import {EVENT_PLATFORMS} from './eventPlatformSelection.service.js'

const statuses=['all','pending','sending','retry','sent','failed','skipped','uncertain','cancelled']
const fields=['id','event_id','language','platform','destination_kind','destination_id','connection_id','destination_name','job_kind','scheduled_at','status','attempts','external_post_id','error_code','error_message','created_at','finished_at']
const invalid=()=>new EventAdminError('Invalid event history filters',400,'EVENT_HISTORY_INVALID')
const unavailable=()=>new EventAdminError('Event history unavailable',503,'EVENT_HISTORY_UNAVAILABLE')
function integer(value,defaultValue){
  if(value===undefined)return defaultValue
  if(typeof value==='string'&&!/^[1-9]\d{0,3}$/.test(value)||typeof value!=='string'&&typeof value!=='number')throw invalid()
  const n=Number(value)
  if(!Number.isSafeInteger(n))throw invalid()
  return n
}
export function createEventMultiHistory(db){
  if(typeof db?.rpc!=='function')throw new TypeError('EVENT_HISTORY_DB_REQUIRED')
  return async function history(input={}){
    const language=requireLanguage(input.language),platform=input.platform??'all',status=input.status??'all',days=integer(input.days,1),page=integer(input.page,1)
    if(!['all',...EVENT_PLATFORMS].includes(platform)||!statuses.includes(status)||![1,7,30].includes(days)||page<1||page>1000)throw invalid()
    const eventId=input.event_id===undefined?null:requireId(input.event_id)
    let response
    try{response=await db.rpc('telegram_event_history_v7',{p_language:language,p_platform:platform,p_status:status,p_days:days,p_page:page,p_event:eventId})}catch{throw unavailable()}
    const result=response?.data
    if(response?.error||!result||result.page!==page||typeof result.has_more!=='boolean'||!Array.isArray(result.items)||result.items.length>10||result.has_more&&result.items.length!==10)throw unavailable()
    const items=result.items.map(row=>{
      if(!row||row.language!==language||!EVENT_PLATFORMS.includes(row.platform)||platform!=='all'&&row.platform!==platform||!statuses.slice(1).includes(row.status)||status!=='all'&&row.status!==status||!Number.isSafeInteger(row.attempts)||row.attempts<0||eventId!==null&&row.event_id!==eventId)throw unavailable()
      try{requireId(row.id);requireId(row.event_id)}catch{throw unavailable()}
      return Object.fromEntries(fields.map(key=>[key,row[key]??null]))
    })
    return {items,page,has_more:result.has_more}
  }
}
