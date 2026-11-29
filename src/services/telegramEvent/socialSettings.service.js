import {EventAdminError,requireId,requireLanguage} from './validation.service.js'

const platforms=new Set(['facebook','instagram','threads'])
const languages=new Set(['km','en','zh','ja','ko'])
const fail=(message,status=400,code='EVENT_SOCIAL_INVALID')=>new EventAdminError(message,status,code)
const unavailable=()=>fail('Event social settings unavailable. Reload and try again.',503,'EVENT_SOCIAL_UNAVAILABLE')
function platform(value){if(!platforms.has(value))throw fail('Unsupported social platform');return value}
function safeRow(row){
  if(!row||!languages.has(row.language)||!platforms.has(row.platform)||typeof row.updated_at!=='string'||!Number.isFinite(Date.parse(row.updated_at))||typeof row.ready!=='boolean'||typeof row.assigned!=='boolean')throw unavailable()
  if(row.connection_id!==null){try{requireId(row.connection_id)}catch{throw unavailable()}}
  return Object.fromEntries(['language','platform','connection_id','updated_at','display_name','external_id','status','token_expires_at','assigned','ready'].map(key=>[key,row[key]??null]))
}
export function createEventSocialSettings(db){
  if(typeof db?.rpc!=='function')throw new TypeError('Missing Supabase client')
  async function rpc(name,args){
    let result
    try{result=await db.rpc(name,args)}catch{throw unavailable()}
    if(result?.error||result?.data==null)throw unavailable()
    return result.data
  }
  return Object.freeze({
    async list(){
      const rows=await rpc('telegram_event_social_list_v4',{})
      if(!Array.isArray(rows)||rows.length!==15)throw unavailable()
      const items=rows.map(safeRow)
      if(new Set(items.map(row=>`${row.language}:${row.platform}`)).size!==15)throw unavailable()
      return {items,publishing_enabled:false}
    },
    async save(language,provider,input){
      requireLanguage(language);platform(provider)
      if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==2||!Object.hasOwn(input,'connection_id')||!Object.hasOwn(input,'updated_at')||typeof input.updated_at!=='string'||input.updated_at.length>64||!Number.isFinite(Date.parse(input.updated_at)))throw fail('Invalid social destination settings')
      const connection=input.connection_id===null?null:requireId(input.connection_id)
      const result=await rpc('telegram_event_social_save_v4',{p_language:language,p_platform:provider,p_connection:connection,p_expected_updated_at:input.updated_at})
      if(result.state==='conflict')throw fail('Settings changed. Reload first.',409,'EVENT_SOCIAL_CONFLICT')
      if(result.state==='account_unavailable')throw fail('Account is unavailable or expired. Select a connected account.',409,'EVENT_SOCIAL_ACCOUNT_UNAVAILABLE')
      if(result.state!=='saved')throw unavailable()
      const item=safeRow(result.item)
      if(item.language!==language||item.platform!==provider||item.connection_id!==connection)throw unavailable()
      return {item,publishing_enabled:false}
    }
  })
}
