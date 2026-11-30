import {classifyShadowSafetySignals} from './shadowAiSafetySignals.js'
const fail=(statusCode,code,message)=>Object.assign(new Error(message),{statusCode,code:`SHADOW_AI_SAFETY_${code}`})
const modes=['off','monitor']
const audiences=['admin','reader','author']
const table='shadow_ai_safety_monitor_settings'
const fields='admin_mode,reader_mode,updated_at'
const unavailable=()=>fail(503,'UNAVAILABLE','Safety monitoring is unavailable.')
const invalid=()=>fail(400,'INVALID','Invalid safety monitor request.')
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu
function unwrap({data,error}){if(error||data==null)throw unavailable();return data}
export function createShadowAiSafetyMonitor({db,now=Date.now,cacheMs=60000}={}){
  if(typeof db?.from!=='function'||typeof db?.rpc!=='function')throw new TypeError('Safety database required')
  let cache=null,pending=null,generation=0
  async function read({fresh=false}={}){
    if(!fresh&&cache&&now()<cache.until)return cache.value
    if(!fresh&&pending)return pending
    const revision=generation
    const promise=(async()=>{const value=unwrap(await db.from(table).select(fields).eq('id',1).single());if(revision===generation)cache={value,until:now()+cacheMs};return value})()
    if(!fresh)pending=promise
    try{return await promise}finally{if(pending===promise)pending=null}
  }
  return Object.freeze({
    read,
    async update(actor,input){
      if(actor?.role!=='owner'||typeof actor.admin_id!=='string'||!actor.admin_id.trim())throw fail(403,'OWNER_REQUIRED','Owner permission required.')
      if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==3||!modes.includes(input.admin_mode)||!modes.includes(input.reader_mode)||typeof input.expected_updated_at!=='string'||!Number.isFinite(Date.parse(input.expected_updated_at)))throw invalid()
      const {data,error}=await db.from(table).update({admin_mode:input.admin_mode,reader_mode:input.reader_mode,updated_at:new Date(now()).toISOString(),updated_by:actor.admin_id}).eq('id',1).eq('updated_at',input.expected_updated_at).select(fields).maybeSingle()
      if(error)throw unavailable();if(!data)throw fail(409,'CONFLICT','Settings changed. Reopen this page.')
      generation++;cache={value:data,until:now()+cacheMs};pending=null;return data
    },
    preview(input){try{return classifyShadowSafetySignals(input)}catch{throw invalid()}},
    async observe({audience,requestId,text,language}={}){
      if(!audiences.includes(audience)||typeof requestId!=='string'||!uuid.test(requestId))throw invalid()
      const settings=await read(),mode=audience==='admin'?settings.admin_mode:settings.reader_mode
      if(mode!=='monitor')return {observed:false,decision:null}
      const signal=classifyShadowSafetySignals({text,language})
      if(!signal.categories.length)return {observed:true,...signal}
      const rows=signal.categories.map(category=>({request_id:requestId,audience,category,language,classifier_version:signal.classifier_version}))
      const {error}=await db.from('shadow_ai_safety_monitor_events').upsert(rows,{onConflict:'request_id,audience,category',ignoreDuplicates:true})
      if(error)throw unavailable()
      return {observed:true,...signal}
    },
    async report(days){if(![1,7,30].includes(days))throw invalid();return unwrap(await db.rpc('shadow_ai_safety_monitor_report_v1',{p_days:days}))}
  })
}
