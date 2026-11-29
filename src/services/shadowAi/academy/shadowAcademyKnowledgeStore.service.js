import { normalizeAcademyKnowledge } from './shadowAcademyKnowledgeInput.js'

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
const validId=value=>typeof value==='string'&&uuid.test(value)
const validVersion=value=>Number.isInteger(value)&&value>=1&&value<2147483647
const fault=(code,message,statusCode)=>Object.assign(new Error(message),{code,statusCode})
const invalid=()=>fault('SHADOW_AI_ACADEMY_INVALID','Invalid Academy knowledge request',400)
const unavailable=()=>fault('SHADOW_AI_ACADEMY_UNAVAILABLE','Academy knowledge is unavailable',503)
const missing=()=>fault('SHADOW_AI_ACADEMY_NOT_FOUND','Academy source was not found',404)

export function createShadowAcademyKnowledgeStore({db}={}) {
  if(typeof db?.rpc!=='function')throw new TypeError('Academy database required')
  async function rpc(name,args){
    let result
    try{result=await db.rpc(name,args).abortSignal(AbortSignal.timeout(5000))}catch{throw unavailable()}
    if(result?.error){if(result.error.code==='22023')throw invalid();throw unavailable()}
    if(!result||!Object.hasOwn(result,'data'))throw unavailable()
    return result.data
  }
  async function write(adminId,id,expectedVersion,input,remove=false){
    if(typeof adminId!=='string'||!adminId.trim()||adminId.trim().length>128|| (id===null?expectedVersion!==0||remove:!validId(id)||!validVersion(expectedVersion)))throw invalid()
    const source=remove?null:normalizeAcademyKnowledge(input)
    const result=await rpc('shadow_ai_academy_write_source_v1',{p_id:id,p_expected_version:expectedVersion,p_kind:source?.kind??null,p_title:source?.title??null,p_category:source?.category??null,p_language:source?.language??null,p_question:source?.question??null,p_chunks:source?.chunks??null,p_admin_id:adminId.trim(),p_delete:remove})
    if(result?.code==='SHADOW_AI_ACADEMY_CONFLICT')throw fault(result.code,'Knowledge changed. Refresh and try again.',409)
    if(result?.code==='SHADOW_AI_ACADEMY_NOT_FOUND')throw missing()
    if(result?.ok!==true||!validId(result.id)||(id!==null&&result.id.toLowerCase()!==id.toLowerCase())||result.version!==expectedVersion+1||result.deleted!==remove)throw unavailable()
    return {id:result.id,version:result.version,deleted:result.deleted}
  }
  return Object.freeze({
    create:(adminId,input)=>write(adminId,null,0,input),
    replace:(adminId,id,expectedVersion,input)=>write(adminId,id,expectedVersion,input),
    remove:(adminId,id,expectedVersion)=>write(adminId,id,expectedVersion,null,true),
    async read(id,version=null){
      if(!validId(id)||(version!==null&&!validVersion(version)))throw invalid()
      const result=await rpc('shadow_ai_academy_read_source_v1',{p_id:id,p_version:version})
      if(result===null)throw missing()
      if(!result||!validId(result.id)||result.id.toLowerCase()!==id.toLowerCase()||!validVersion(result.version)||(version!==null&&result.version!==version)||!Array.isArray(result.chunks)||result.chunks.length>64||typeof result.deleted!=='boolean')throw unavailable()
      if(version===null&&result.deleted)throw missing()
      return result
    },
    async list({after=null,limit=20}={}){
      if((after!==null&&!validId(after))||!Number.isInteger(limit)||limit<1||limit>30)throw invalid()
      const result=await rpc('shadow_ai_academy_list_sources_v1',{p_after:after,p_limit:limit})
      if(!result||!Array.isArray(result.sources)||result.sources.length>limit||typeof result.has_more!=='boolean'||(result.has_more?!validId(result.next_after):result.next_after!==null))throw unavailable()
      return result
    },
  })
}
