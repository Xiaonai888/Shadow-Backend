import {EventAdminError,requireId,requireLanguage,requireRevision,validateSave} from './validation.service.js'
import {buildEventSocialPost} from './socialEventPost.service.js'

export const EVENT_PLATFORMS=Object.freeze(['telegram','facebook','instagram','threads'])
const invalid=()=>new EventAdminError('Select valid publishing platforms',400,'EVENT_SOCIAL_PLATFORM_INVALID')
const unavailable=()=>new EventAdminError('Event platform settings unavailable',503,'EVENT_SOCIAL_PLATFORM_UNAVAILABLE')
export function normalizeEventPlatforms(value){
  if(!Array.isArray(value)||value.length>EVENT_PLATFORMS.length||value.some(p=>!EVENT_PLATFORMS.includes(p))||new Set(value).size!==value.length)throw invalid()
  return EVENT_PLATFORMS.filter(p=>value.includes(p))
}
export function validatePlatformEventSave(input,{publicUrl}={}){
  if(!input||!Array.isArray(input.contents))throw invalid()
  const selections=new Map()
  const contents=input.contents.map(item=>{
    if(!item||typeof item!=='object'||Array.isArray(item))throw invalid()
    const {platforms,...content}=item
    const language=requireLanguage(content.language)
    if(Object.hasOwn(item,'platforms'))selections.set(language,normalizeEventPlatforms(platforms))
    return content
  })
  const validated=validateSave({...input,contents},{publicUrl})
  validated.contents=validated.contents.map(content=>{
    if(!selections.has(content.language))return content
    const platforms=selections.get(content.language)
    if(content.enabled&&input.status==='active'){
      if(!platforms.length)throw new EventAdminError('Select a publishing platform for every enabled language',400,'EVENT_SOCIAL_PLATFORM_REQUIRED')
      for(const platform of platforms.filter(p=>p!=='telegram')){
        try{buildEventSocialPost({...content,platform},{publicUrl})}catch(e){throw new EventAdminError(`${content.language} / ${platform}: ${e.code||'EVENT_SOCIAL_CONTENT_INVALID'}`,400,e.code||'EVENT_SOCIAL_CONTENT_INVALID')}
      }
    }
    return {...content,platforms}
  })
  return validated
}
const errorMap={EVENT_NOT_FOUND:[404,'Event not found'],EVENT_CONFLICT:[409,'Event changed; reload first'],EVENT_INVALID_INPUT:[400,'Invalid event data'],EVENT_INVALID_STATUS:[400,'Invalid event status'],EVENT_INVALID_SCHEDULE:[400,'Invalid schedule'],EVENT_NO_FUTURE_SLOT:[400,'No future schedule'],EVENT_NO_ENABLED_CONTENT:[400,'Enable at least one language'],EVENT_CHANNEL_NOT_READY:[400,'Configure a Telegram Channel or Group first'],EVENT_SOCIAL_PLATFORM_INVALID:[400,'Invalid publishing platforms'],EVENT_SOCIAL_PLATFORM_REQUIRED:[400,'Select at least one publishing platform'],EVENT_SOCIAL_TARGET_NOT_READY:[400,'Configure connected accounts for each selected platform']}
export function createEventPlatformSelection(db,{publicUrl,wake=()=>{}}={}){
  if(typeof db?.rpc!=='function')throw new TypeError('EVENT_PLATFORM_DB_REQUIRED')
  async function call(name,args){
    let response
    try{response=await db.rpc(name,args)}catch{throw unavailable()}
    if(!response||response.data===undefined)throw unavailable()
    if(response.error){const code=response.error.message;if(Object.hasOwn(errorMap,code))throw new EventAdminError(errorMap[code][1],errorMap[code][0],code);throw unavailable()}
    return response.data
  }
  return Object.freeze({
    async detail(id){
      id=requireId(id)
      const row=await call('telegram_event_platform_detail_v7',{p_event:id})
      if(row===null)throw new EventAdminError('Event not found',404,'EVENT_NOT_FOUND')
      if(row.id!==id||!Array.isArray(row.contents)||row.contents.length>5)throw unavailable()
      try{for(const c of row.contents){requireLanguage(c.language);c.platforms=normalizeEventPlatforms(c.platforms)}}catch{throw unavailable()}
      return row
    },
    async save(id,input){
      const {event,contents}=validatePlatformEventSave(input,{publicUrl})
      const eventId=id==null?null:requireId(id)
      if(eventId===null&&(input.revision!==undefined||!contents.length))throw invalid()
      const revision=eventId===null?null:requireRevision(input.revision)
      const saved=await call('telegram_event_admin_save_v7',{p_id:eventId,p_revision:revision,p_event:event,p_contents:contents})
      try{requireId(saved)}catch{throw unavailable()}
      if(eventId!==null&&saved!==eventId)throw unavailable()
      try{wake()}catch{}
      return {id:saved}
    }
  })
}
