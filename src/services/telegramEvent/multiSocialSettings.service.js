import {EventAdminError,requireId,requireLanguage} from './validation.service.js'

const platforms=new Set(['facebook','instagram','threads'])
const languages=new Set(['km','en','zh','ja','ko'])
const statuses=new Set(['connected','reauth_required','revoked','disabled'])
const fail=(message,status=400,code='EVENT_SOCIAL_INVALID')=>new EventAdminError(message,status,code)
const unavailable=()=>fail('Event social settings unavailable. Reload and try again.',503,'EVENT_SOCIAL_UNAVAILABLE')
const timestamp=value=>typeof value==='string'&&value.length<=64&&Number.isFinite(Date.parse(value))
const maxTargets=20
function safeSlot(row){
  if(!row||!languages.has(row.language)||!platforms.has(row.platform)||!timestamp(row.updated_at)||!Array.isArray(row.targets)||row.targets.length>maxTargets)throw unavailable()
  const seen=new Set()
  const targets=row.targets.map(t=>{
    let id
    try{id=requireId(t?.connection_id)}catch{throw unavailable()}
    if(seen.has(id)||typeof t.display_name!=='string'||!t.display_name.trim()||t.display_name.length>300||typeof t.external_id!=='string'||!/^\d{1,40}$/.test(t.external_id)||!statuses.has(t.status)||t.token_expires_at!==null&&!timestamp(t.token_expires_at)||typeof t.assigned!=='boolean'||typeof t.ready!=='boolean'||t.ready&&!t.assigned)throw unavailable()
    seen.add(id)
    return {connection_id:id,display_name:t.display_name,external_id:t.external_id,status:t.status,token_expires_at:t.token_expires_at,assigned:t.assigned,ready:t.ready}
  })
  return {language:row.language,platform:row.platform,updated_at:row.updated_at,targets}
}
export function createEventMultiSocialSettings(db){
  if(typeof db?.rpc!=='function')throw new TypeError('Missing Supabase client')
  async function rpc(name,args){
    let result
    try{result=await db.rpc(name,args)}catch{throw unavailable()}
    if(result?.error||result?.data==null)throw unavailable()
    return result.data
  }
  return Object.freeze({
    async list(){
      const rows=await rpc('telegram_event_social_list_v5',{})
      if(!Array.isArray(rows)||rows.length!==15)throw unavailable()
      const items=rows.map(safeSlot)
      if(new Set(items.map(row=>`${row.language}:${row.platform}`)).size!==15)throw unavailable()
      return {items,max_targets:maxTargets,publishing_enabled:false}
    },
    async save(language,platform,input){
      requireLanguage(language)
      if(!platforms.has(platform)||!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==2||!Object.hasOwn(input,'connection_ids')||!Object.hasOwn(input,'updated_at')||!timestamp(input.updated_at)||!Array.isArray(input.connection_ids)||input.connection_ids.length>maxTargets)throw fail('Invalid social destination settings')
      const ids=input.connection_ids.map(requireId)
      if(new Set(ids).size!==ids.length)throw fail('Duplicate social destinations')
      const result=await rpc('telegram_event_social_save_v5',{p_language:language,p_platform:platform,p_connections:ids,p_expected_updated_at:input.updated_at})
      if(result.state==='conflict')throw fail('Settings changed. Reload first.',409,'EVENT_SOCIAL_CONFLICT')
      if(result.state==='account_unavailable')throw fail('A selected account is unavailable or expired. Remove it or reconnect.',409,'EVENT_SOCIAL_ACCOUNT_UNAVAILABLE')
      if(result.state!=='saved')throw unavailable()
      const item=safeSlot(result.item)
      if(item.language!==language||item.platform!==platform||item.targets.length!==ids.length||item.targets.some(t=>!ids.includes(t.connection_id)))throw unavailable()
      return {item,max_targets:maxTargets,publishing_enabled:false}
    }
  })
}
